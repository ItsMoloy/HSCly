import { NextRequest, NextResponse } from "next/server";
import {
  ADMIN_SESSION_COOKIE,
  ADMIN_SESSION_TTL_SECONDS,
  createAdminSessionToken,
  isAdminConfigured,
  verifyAdminPassword,
} from "@/lib/adminAuth";

export async function POST(req: NextRequest) {
  try {
    if (!isAdminConfigured()) {
      return NextResponse.json(
        { error: "ADMIN_PASSWORD সেট করা নেই। .env.local চেক করুন।" },
        { status: 500 }
      );
    }

    const body = await req.json().catch(() => null);
    const password =
      typeof body?.password === "string" ? body.password : "";

    if (!password) {
      return NextResponse.json(
        { error: "পাসওয়ার্ড লিখুন।" },
        { status: 400 }
      );
    }

    if (!verifyAdminPassword(password)) {
      return NextResponse.json(
        { error: "পাসওয়ার্ড সঠিক নয়।" },
        { status: 401 }
      );
    }

    const response = NextResponse.json({ success: true });
    response.cookies.set(ADMIN_SESSION_COOKIE, createAdminSessionToken(), {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: ADMIN_SESSION_TTL_SECONDS,
    });

    return response;
  } catch (err) {
    console.error("ADMIN LOGIN ERROR:", err);
    return NextResponse.json(
      { error: "লগইন করা যায়নি। আবার চেষ্টা করুন।" },
      { status: 500 }
    );
  }
}
