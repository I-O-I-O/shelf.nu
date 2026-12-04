import type { EmailCommunication } from "./message";

/** The operator sets this only after confirming the verified lab mailbox is monitored. */
export function monitoredReplyAddress() {
  const mailbox = process.env.IOIO_MONITORED_REPLY_TO?.trim().toLowerCase();
  return mailbox === "ioiolab@proton.me" ? mailbox : undefined;
}

export function staffNoteCommunication(
  author: string,
  body: string
): EmailCommunication {
  return {
    kind: "automatic-with-note",
    note: { author, body },
    replies:
      process.env.IOIO_STAFF_NOTES_ENABLE_REPLIES === "true" &&
      Boolean(monitoredReplyAddress()),
  };
}
