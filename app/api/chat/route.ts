import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseServerClient } from "@/lib/supabase";
import { embedText } from "@/lib/embeddings";
import { CHAT_MODEL, EMBEDDING_MODEL, geminiChat } from "@/lib/gemini";

const NOT_FOUND_ANSWER =
  "দুঃখিত, এই প্রশ্নটির উত্তর আমার আপলোড করা বইয়ে নেই।";

const FREE_QUESTION_LIMIT = 5;
const PAID_STATUSES = new Set(["approved", "active", "paid"]);

const PAYMENT_REQUIRED_MESSAGE =
  "আপনার ৫টি ফ্রি প্রশ্ন শেষ হয়ে গেছে। আরও প্রশ্ন করতে অনুগ্রহ করে পেমেন্ট সম্পন্ন করুন।";

const GENERIC_ERROR_MESSAGE =
  "দুঃখিত, উত্তর তৈরি করতে সমস্যা হয়েছে। অনুগ্রহ করে একটু পরে আবার চেষ্টা করুন।";

const GEMINI_AUTH_ERROR_MESSAGE =
  "Gemini API কী সঠিক নয় বা মেয়াদোত্তীর্ণ। অনুগ্রহ করে অ্যাডমিনকে GEMINI_API_KEY আপডেট করতে বলুন।";

const ACCESS_ERROR_MESSAGE =
  "আপনার অ্যাক্সেস যাচাই করা যায়নি। অনুগ্রহ করে অ্যাডমিনকে জানান।";

const EMBEDDING_ERROR_MESSAGE =
  "প্রশ্নটি প্রসেস করা যায়নি। অনুগ্রহ করে একটু পরে আবার চেষ্টা করুন।";

const SEARCH_ERROR_MESSAGE =
  "বই থেকে তথ্য খুঁজে বের করা যায়নি। অনুগ্রহ করে অ্যাডমিনকে জানান।";

const ANSWER_ERROR_MESSAGE =
  "উত্তর তৈরি করা যায়নি। অনুগ্রহ করে একটু পরে আবার চেষ্টা করুন।";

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

function getErrorStatus(err: unknown): number | undefined {
  if (!err || typeof err !== "object") return undefined;
  const status = (err as { status?: unknown }).status;
  return typeof status === "number" ? status : undefined;
}

function isGeminiAuthError(err: unknown): boolean {
  const status = getErrorStatus(err);
  if (status === 401 || status === 403) return true;

  const message = err instanceof Error ? err.message : String(err ?? "");
  return /API key not valid|UNAUTHENTICATED|ACCESS_TOKEN_TYPE_UNSUPPORTED|PERMISSION_DENIED|invalid api key/i.test(
    message
  );
}

function formatError(err: unknown): string {
  if (err instanceof Error) {
    const status = getErrorStatus(err);
    return `${err.name}${status ? ` (status ${status})` : ""}: ${err.message}`;
  }
  return String(err);
}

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
    const body = await req.json().catch(() => null);

    if (!body || typeof body !== "object") {
      console.error("[chat] Invalid or empty JSON request body");
      return NextResponse.json(
        { error: "অনুরোধটি সঠিকভাবে পাঠানো হয়নি। আবার চেষ্টা করুন।" },
        { status: 400 }
      );
    }

    const question =
      typeof body.question === "string" ? body.question.trim() : "";
    const deviceId =
      typeof body.deviceId === "string" ? body.deviceId.trim() : "";

    if (!question) {
      console.error("[chat] Validation failed: question is missing");
      return NextResponse.json(
        { error: "প্রশ্ন খালি রাখা যাবে না।" },
        { status: 400 }
      );
    }

    if (!deviceId) {
      console.error("[chat] Validation failed: deviceId is missing");
      return NextResponse.json(
        {
          error:
            "ডিভাইস আইডি পাওয়া যায়নি। পেজ রিলোড করে আবার চেষ্টা করুন।",
        },
        { status: 400 }
      );
    }

    const supabase = getSupabaseServerClient();

    let access: AccessResult;
    try {
      access = await checkAndConsumeAccess(supabase, deviceId);
    } catch (err) {
      console.error(
        "[chat] user_access check failed. Ensure migration 003_user_access.sql has been applied:",
        formatError(err)
      );
      return NextResponse.json(
        { error: ACCESS_ERROR_MESSAGE, code: "ACCESS_CHECK_FAILED" },
        { status: 500 }
      );
    }

    if (!access.allowed) {
      console.log("[chat] Free question limit reached; payment required");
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
    let queryEmbedding: number[];
    try {
      console.log(`[chat] Creating query embedding (model=${EMBEDDING_MODEL})`);
      queryEmbedding = await embedText(question);

      if (!Array.isArray(queryEmbedding) || queryEmbedding.length === 0) {
        throw new Error(
          `Embedding API returned an empty vector for model=${EMBEDDING_MODEL}`
        );
      }
    } catch (err) {
      console.error(
        `[chat] Embedding failed (model=${EMBEDDING_MODEL}):`,
        formatError(err)
      );
      return NextResponse.json(
        {
          error: isGeminiAuthError(err)
            ? GEMINI_AUTH_ERROR_MESSAGE
            : EMBEDDING_ERROR_MESSAGE,
          code: "EMBEDDING_FAILED",
        },
        { status: 502 }
      );
    }

    console.log(
      `[chat] Embedding created successfully (model=${EMBEDDING_MODEL}, dimensions=${queryEmbedding.length})`
    );

    // STEP 2 — Vector search across ALL uploaded books
    const { data: matches, error } = await supabase.rpc("match_chunks", {
      query_embedding: queryEmbedding,
      match_count: 5,
    });

    if (error) {
      console.error("[chat] Supabase RPC match_chunks failed:", {
        message: error.message,
        code: error.code,
        details: error.details,
        hint: error.hint,
      });
      console.error(
        "[chat] Check that supabase/migrations/002_multi_book_search.sql has been applied and defines match_chunks(query_embedding vector(768), match_count int)."
      );
      return NextResponse.json(
        { error: SEARCH_ERROR_MESSAGE, code: "RPC_FAILED" },
        { status: 500 }
      );
    }

    if (!matches || matches.length === 0) {
      console.warn(
        "[chat] No matching chunks found. If books were uploaded, verify the chunks table has rows."
      );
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
    let result: Awaited<ReturnType<typeof geminiChat.generateContent>>;
    try {
      console.log(
        `[chat] Generating answer with model=${CHAT_MODEL} (chunks=${matches.length})`
      );
      result = await geminiChat.generateContent({
        systemInstruction: SYSTEM_PROMPT,
        prompt: `নিচে আপলোড করা বই থেকে প্রাপ্ত প্রাসঙ্গিক অংশগুলো দেওয়া হলো:

${context}

শিক্ষার্থীর প্রশ্ন:
${question}

বাংলায় উত্তর:`,
      });
    } catch (err) {
      console.error(
        `[chat] Gemini generateContent failed (model=${CHAT_MODEL}):`,
        formatError(err)
      );
      return NextResponse.json(
        {
          error: isGeminiAuthError(err)
            ? GEMINI_AUTH_ERROR_MESSAGE
            : ANSWER_ERROR_MESSAGE,
          code: "GEMINI_FAILED",
        },
        { status: 502 }
      );
    }

    const answer = result.response.text().trim() || NOT_FOUND_ANSWER;

    console.log(
      `[chat] Answer generated successfully (model=${CHAT_MODEL}, chunks=${matches.length})`
    );

    return NextResponse.json({
      answer,
      sourceChunks: matches.map((m: { content: string }) => m.content),
      freeQuestionsRemaining: access.freeQuestionsRemaining,
    });
  } catch (err) {
    console.error("[chat] Unexpected error:", formatError(err));

    return NextResponse.json(
      { error: GENERIC_ERROR_MESSAGE, code: "UNEXPECTED_ERROR" },
      { status: 500 }
    );
  }
}
