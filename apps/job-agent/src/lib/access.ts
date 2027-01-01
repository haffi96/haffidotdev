import { getEnv } from "./env";

/**
 * An account is approved when its email is listed in ALLOWED_EMAILS and has been verified.
 * Verification matters because the app sends no confirmation emails, so an unverified address proves nothing.
 * An unset or empty list approves nobody.
 */
export function isApprovedUser(user: { email: string; emailVerified: boolean }) {
  const allowed = (getEnv().ALLOWED_EMAILS || "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);

  return user.emailVerified && allowed.includes(user.email.toLowerCase());
}
