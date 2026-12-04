import { renderEmailMessage } from "./message";

export const authEmailTypes = {
  CONFIRMATION: [
    "Verify your IOIO Lab email",
    "Enter this one-time code on the IOIO Lab verification page:",
    null,
  ],
  MAGIC_LINK: [
    "Your IOIO Lab sign-in code",
    "Enter this one-time code on the IOIO Lab sign-in page:",
    null,
  ],
  RECOVERY: [
    "Reset your IOIO Lab password",
    "Use the secure link below to reset your password.",
    "Reset password",
  ],
  INVITE: [
    "Join IOIO Lab",
    "You have been invited to create an IOIO Lab account.",
    "Accept the invite",
  ],
  EMAIL_CHANGE: [
    "Confirm your IOIO Lab email change",
    "Confirm the change you requested to your account email address.",
    "Confirm email change",
  ],
  REAUTHENTICATION: [
    "Your IOIO Lab verification code",
    "Enter this one-time code to verify your identity:",
    null,
  ],
} as const;

export function renderSupabaseAuthEmail(
  type: keyof typeof authEmailTypes,
  origin: string,
  preview = false
) {
  const [subject, instruction, label] = authEmailTypes[type];
  const sampleUrl = "https://auth.example.test/synthetic-confirmation";
  const message = renderEmailMessage({
    subject,
    origin,
    body: `${instruction}${
      label ? "" : ` ${preview ? "000000" : "{{ .Token }}"}`
    }\n\nIf you didn't request this, you can ignore this message. Do not share any links or codes.`,
    ...(label && { action: { url: sampleUrl, label } }),
  });
  return preview
    ? message
    : {
        ...message,
        html: message.html.replaceAll(sampleUrl, "{{ .ConfirmationURL }}"),
        text: message.text.replaceAll(sampleUrl, "{{ .ConfirmationURL }}"),
      };
}
