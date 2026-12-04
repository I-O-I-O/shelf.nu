import { SERVER_URL } from "~/utils/env";
import { renderEmailMessage } from "./message";

export function renderPasswordResetEmail({
  resetUrl,
  otp,
}: {
  resetUrl: string;
  otp: string;
}) {
  return renderEmailMessage({
    origin: SERVER_URL,
    subject: "Reset your IOIO Lab password",
    body: `A request was made to reset your IOIO Lab password.\n\nYou can also enter this one-time code on the password reset page: ${otp}\n\nIf you did not request a password reset, you can ignore this email. Do not share the link or code.`,
    action: { url: resetUrl, label: "Reset password" },
  });
}

export const passwordResetTextEmail = (
  input: Parameters<typeof renderPasswordResetEmail>[0]
) => renderPasswordResetEmail(input).text;
export const passwordResetHtmlEmail = (
  input: Parameters<typeof renderPasswordResetEmail>[0]
) => renderPasswordResetEmail(input).html;
