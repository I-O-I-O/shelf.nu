import { createHmac, timingSafeEqual } from "node:crypto";
import { createCookie } from "react-router";
import { getSupabaseAdmin } from "~/integrations/supabase/client";
import { SESSION_SECRET } from "~/utils/env";
import { ShelfError } from "~/utils/error";

const maxAge = 60 * 60;
const pendingEmailChange = createCookie("pending-email-change", {
  httpOnly: true,
  sameSite: "lax",
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge,
  secrets: [SESSION_SECRET],
});

type EmailChange = { userId: string; newEmail: string; otp: string };

function digest({ userId, newEmail, otp }: EmailChange) {
  return createHmac("sha256", SESSION_SECRET)
    .update(JSON.stringify(["email-change-otp", userId, newEmail, otp]))
    .digest();
}

function invalidChallenge() {
  return new ShelfError({
    cause: null,
    message:
      "Invalid or expired verification code. Request a new code if needed.",
    label: "Auth",
    status: 400,
    shouldBeCaptured: false,
  });
}

export function setPendingEmailChange(
  change: EmailChange,
  providerUserId: string | undefined
) {
  if (providerUserId !== change.userId) throw invalidChallenge();

  // Bind the OTP to this account and address without putting the code itself
  // in the browser. The signed expiry also applies to a replayed cookie.
  return pendingEmailChange.serialize({
    userId: change.userId,
    newEmail: change.newEmail,
    expiresAt: Date.now() + maxAge * 1000,
    digest: digest(change).toString("hex"),
  });
}

export function clearPendingEmailChange() {
  return pendingEmailChange.serialize("", { maxAge: 0 });
}

export async function verifyPendingEmailChange(
  request: Request,
  change: EmailChange
) {
  const pending = await pendingEmailChange
    .parse(request.headers.get("Cookie"))
    .catch(() => null);
  if (
    !pending ||
    pending.userId !== change.userId ||
    pending.newEmail !== change.newEmail ||
    typeof pending.expiresAt !== "number" ||
    pending.expiresAt <= Date.now() ||
    typeof pending.digest !== "string" ||
    !/^[0-9a-f]{64}$/u.test(pending.digest) ||
    !timingSafeEqual(Buffer.from(pending.digest, "hex"), digest(change))
  ) {
    throw invalidChallenge();
  }

  // Verify only after the binding check. Supabase can change the target
  // account's address as a side effect of accepting an email-change OTP.
  const { auth } = getSupabaseAdmin();
  const { data, error } = await auth.verifyOtp({
    email: pending.newEmail,
    token: change.otp,
    type: "email_change",
  });
  if (error) throw invalidChallenge();
  if (data.user?.id) {
    if (data.user.id !== change.userId) throw invalidChallenge();
    return;
  }

  // With Secure Email Change, GoTrue can accept the new-address code
  // without returning a user ID. Check the original account's provider
  // record before the existing flow synchronizes its address.
  const { data: account, error: accountError } = await auth.admin.getUserById(
    change.userId
  );
  const target = change.newEmail.toLowerCase();
  if (
    accountError ||
    account.user?.id !== change.userId ||
    (account.user.new_email?.toLowerCase() !== target &&
      account.user.email?.toLowerCase() !== target)
  ) {
    throw invalidChallenge();
  }
}
