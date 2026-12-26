import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase";

const VALID_PLANS = new Set(["monthly", "full"]);

function normalizeBdPhone(value: string): string {
  const digits = value.replace(/\D/g, "");
  if (digits.length === 13 && digits.startsWith("880")) {
    return `0${digits.slice(3)}`;
  }
  if (digits.length === 14 && digits.startsWith("8801")) {
    return `0${digits.slice(3)}`;
  }
  return digits;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const deviceId =
      typeof body?.deviceId === "string" ? body.deviceId.trim() : "";
    const plan = typeof body?.plan === "string" ? body.plan.trim() : "";
    const senderNumberRaw =
      typeof body?.senderNumber === "string" ? body.senderNumber : "";
    const trxId = typeof body?.trxId === "string" ? body.trxId.trim() : "";

    if (!deviceId) {
      return NextResponse.json(
        { error: "deviceId is required" },
        { status: 400 }
      );
    }

    if (!VALID_PLANS.has(plan)) {
      return NextResponse.json(
        { error: "সঠিক প্ল্যান নির্বাচন করুন" },
        { status: 400 }
      );
    }

    const senderNumber = normalizeBdPhone(senderNumberRaw);
    if (!/^01[3-9]\d{8}$/.test(senderNumber)) {
      return NextResponse.json(
        { error: "সঠিক ১১ ডিজিটের বিকাশ/নগদ নম্বর দিন" },
        { status: 400 }
      );
    }

    if (trxId.length < 4) {
      return NextResponse.json(
        { error: "সঠিক TrxID দিন" },
        { status: 400 }
      );
    }

    const supabase = getSupabaseServerClient();

    const { error } = await supabase.from("user_access").upsert(
      {
        device_id: deviceId,
        payment_status: "pending",
        plan,
        sender_number: senderNumber,
        trx_id: trxId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "device_id" }
    );

    if (error) {
      throw new Error(error.message);
    }

    return NextResponse.json({
      success: true,
      paymentStatus: "pending",
    });
  } catch (err) {
    console.error("PAYMENT API ERROR:", err);
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Payment submission failed",
      },
      { status: 500 }
    );
  }
}
