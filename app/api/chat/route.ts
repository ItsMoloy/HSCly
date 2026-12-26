import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseServerClient } from "@/lib/supabase";
import { embedText } from "@/lib/embeddings";
import { geminiChat } from "@/lib/gemini";

const NOT_FOUND_ANSWER =
  "দুঃখিত, এই প্রশ্নটির উত্তর আমার আপলোড করা বইয়ে নেই।";

const FREE_QUESTION_LIMIT = 5;
const PAID_STATUSES = new Set(["approved", "active", "paid"]);

const PAYMENT_REQUIRED_MESSAGE =
  "আপনার ৫টি ফ্রি প্রশ্ন শেষ হয়ে গেছে। আরও প্রশ্ন করতে অনুগ্রহ করে পেমেন্ট সম্পন্ন করুন।";

const SYSTEM_PROMPT = `তুমি HSC শিক্ষার্থীদের জন্য একজন AI টিউটর।

কঠোরভাবে এই নিয়মগুলো মেনে চলবে:
- সব উত্তর শুধুমাত্র বাংলা ভাষায় দেবে।
- নিচে দেওয়া প্রসঙ্গের (retrieved chunks) তথ্যের ভিত্তিতে ONLY উত্তর দেবে।
- প্রসঙ্গে নেই এমন কোনো তথ্য নিজে থেকে যোগ করবে না, অনুমান করবে না বা বানিয়ে বলবে না।
- প্রসঙ্গে উত্তর না থাকলে হুবহু এই বাক্যটি বলবে: ${NOT_FOUND_ANSWER}
- শিক্ষার্থীর প্রশ্নের সাথে প্রাসঙ্গিক অংশ থাকলে সহজ ও পরিষ্কার বাংলায় ব্যাখ্যা করে উত্তর দেবে।`;

type UserAccessRow = {
  device_id: string;
  free_questions_used: number | null;
  payment_status: string | null;
};

type AccessResult =
  | {
      allowed: true;
      paid: boolean;
      paymentStatus: string;
      freeQuestionsRemaining: number | null;
    }
  | {
      allowed: false;
      paymentStatus: string;
    };

async function checkAndConsumeAccess(
  supabase: SupabaseClient,
  deviceId: string
): Promise<AccessResult> {
  const { data: existing, error } = await supabase
    .from("user_access")
    .select("device_id, free_questions_used, payment_status")
    .eq("device_id", deviceId)
    .maybeSingle<UserAccessRow>();

  if (error) {
    throw new Error(error.message);
  }

  const paymentStatus = (existing?.payment_status ?? "none").toLowerCase();

  if (PAID_STATUSES.has(paymentStatus)) {
    return {
      allowed: true,
      paid: true,
      paymentStatus,
      freeQuestionsRemaining: null,
    };
  }

  const used = existing?.free_questions_used ?? 0;

  if (used >= FREE_QUESTION_LIMIT) {
    return {
      allowed: false,
      paymentStatus,
    };
  }

  const nextUsed = used + 1;

  if (!existing) {
    const { error: insertError } = await supabase
      .from("user_access")
      .insert({
        device_id: deviceId,
        free_questions_used: nextUsed,
        payment_status: "none",
      });

    if (insertError) {
      // Another parallel request may have created the row first; retry once.
      if (insertError.code === "23505") {
        return checkAndConsumeAccess(supabase, deviceId);
      }
      throw new Error(insertError.message);
    }
  } else {
    const { error: updateError } = await supabase
      .from("user_access")
      .update({
        free_questions_used: nextUsed,
        updated_at: new Date().toISOString(),
      })
      .eq("device_id", deviceId);

    if (updateError) {
      throw new Error(updateError.message);
    }
  }

  return {
    allowed: true,
    paid: false,
    paymentStatus,
    freeQuestionsRemaining: FREE_QUESTION_LIMIT - nextUsed,
  };
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const question =
      typeof body?.question === "string" ? body.question.trim() : "";
    const deviceId =
      typeof body?.deviceId === "string" ? body.deviceId.trim() : "";

    if (!question) {
      return NextResponse.json(
        { error: "question is required" },
        { status: 400 }
      );
    }

    if (!deviceId) {
      return NextResponse.json(
        { error: "deviceId is required" },
        { status: 400 }
      );
    }

    const supabase = getSupabaseServerClient();

    const access = await checkAndConsumeAccess(supabase, deviceId);

    if (!access.allowed) {
      return NextResponse.json(
        {
          error: PAYMENT_REQUIRED_MESSAGE,
          code: "PAYMENT_REQUIRED",
          paymentRequired: true,
          paymentStatus: access.paymentStatus,
        },
        { status: 402 }
      );
    }

    // STEP 1 — Embedding
    const queryEmbedding = await embedText(question);

    // STEP 2 — Vector search across ALL uploaded books
    const { data: matches, error } = await supabase.rpc("match_chunks", {
      query_embedding: queryEmbedding,
      match_count: 5,
    });

    if (error) {
      console.error("SUPABASE RPC ERROR:", error);
      throw new Error(error.message);
    }

    if (!matches || matches.length === 0) {
      return NextResponse.json({
        answer: NOT_FOUND_ANSWER,
        sourceChunks: [],
        freeQuestionsRemaining: access.freeQuestionsRemaining,
      });
    }

    const context = matches
      .map((m: { content: string }) => m.content)
      .join("\n\n---\n\n");

    // STEP 3 — Gemini chat
    const result = await geminiChat.generateContent({
      systemInstruction: SYSTEM_PROMPT,
      prompt: `নিচে আপলোড করা বই থেকে প্রাপ্ত প্রাসঙ্গিক অংশগুলো দেওয়া হলো:

${context}

শিক্ষার্থীর প্রশ্ন:
${question}

বাংলায় উত্তর:`,
    });

    const answer = result.response.text().trim() || NOT_FOUND_ANSWER;

    return NextResponse.json({
      answer,
      sourceChunks: matches.map((m: { content: string }) => m.content),
      freeQuestionsRemaining: access.freeQuestionsRemaining,
    });
  } catch (err) {
    console.error("CHAT API ERROR:", err);

    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "Chat failed",
      },
      { status: 500 }
    );
  }
}
