import { cleanEmailSubject, renderEmailMessage } from "~/emails/message";

export function renderStaffMessage({
  subject,
  body,
  firstName,
  origin,
}: {
  subject: string;
  body: string;
  firstName: string | null;
  origin: string;
}) {
  const personalize = (value: string) =>
    value.replace(
      /\{\{\s*firstName\s*\}\}/gu,
      () => firstName?.trim() || "there"
    );
  if (
    !subject.trim() ||
    subject.length > 200 ||
    cleanEmailSubject(subject) !== subject.trim() ||
    !body.trim() ||
    body.length > 5000 ||
    /\{\{|\}\}/u.test(
      `${subject}\n${body}`.replace(/\{\{\s*firstName\s*\}\}/gu, "")
    )
  )
    throw new Error(
      "Enter a one-line subject, a message, and use only {{firstName}} for personalization."
    );
  return renderEmailMessage({
    subject: personalize(subject),
    body: personalize(body),
    origin,
    communication: { kind: "personal" },
  });
}
