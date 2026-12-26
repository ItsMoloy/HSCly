import { createHash, createHmac, timingSafeEqual } from "crypto";
import { cookies } from "next/headers";

export const ADMIN_SESSION_COOKIE = "hsc_admin_session";
export const ADMIN_SESSION_TTL_SECONDS = 12 * 60 * 60;

function getAdminPassword(): string {
  return process.env.ADMIN_PASSWORD ?? "";
}

export function isAdminConfigured(): boolean {
  return getAdminPassword().length > 0;
}

export function verifyAdminPassword(input: string): boolean {
  const password = getAdminPassword();
  if (!password || !input) return false;

  // Hash both values to fixed-length digests before a constant-time compare.
  const inputDigest = createHash("sha256").update(input).digest();
  const passwordDigest = createHash("sha256").update(password).digest();

  return timingSafeEqual(inputDigest, passwordDigest);
}

export function createAdminSessionToken(now = Date.now()): string {
  const password = getAdminPassword();
  if (!password) {
    throw new Error("ADMIN_PASSWORD is not configured");
  }

  const expiresAt = now + ADMIN_SESSION_TTL_SECONDS * 1000;
  const signature = createHmac("sha256", password)
    .update(String(expiresAt))
    .digest("hex");

  return `${expiresAt}.${signature}`;
}

export function verifyAdminSessionToken(
  token: string | undefined | null
): boolean {
  const password = getAdminPassword();
  if (!password || !token) return false;

  const [expiresRaw, signature] = token.split(".");
  if (!expiresRaw || !signature) return false;

  const expiresAt = Number(expiresRaw);
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return false;

  const expected = createHmac("sha256", password)
    .update(expiresRaw)
    .digest("hex");

  const providedBuffer = Buffer.from(signature, "hex");
  const expectedBuffer = Buffer.from(expected, "hex");
  if (providedBuffer.length !== expectedBuffer.length) return false;

  return timingSafeEqual(providedBuffer, expectedBuffer);
}

export async function isAdminAuthenticated(): Promise<boolean> {
  const cookieStore = await cookies();
  const token = cookieStore.get(ADMIN_SESSION_COOKIE)?.value;
  return verifyAdminSessionToken(token);
}
