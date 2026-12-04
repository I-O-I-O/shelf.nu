import { renderEmailMessage } from "~/emails/message";

export function renderInactivityWarning(removeAt: Date, origin: string) {
  return renderEmailMessage({
    subject: "Your IOIO Lab account is scheduled for removal",
    origin,
    body: `Your student account is scheduled for removal on ${removeAt
      .toISOString()
      .slice(
        0,
        10
      )} (UTC) due to inactivity. To keep it, sign in and open your IOIO Lab dashboard before that date. Your borrowing approval is managed separately.`,
    action: { label: "Open IOIO Lab", url: `${origin}/ioio` },
  });
}
