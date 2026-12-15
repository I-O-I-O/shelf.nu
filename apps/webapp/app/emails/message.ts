import { IOIO_LOGO_WHITE_PATH, ioioBrand } from "../config/ioio-brand";

export type EmailCommunication =
  | { kind: "automatic" }
  | {
      kind: "automatic-with-note";
      note: { author: string; body: string };
      replies?: boolean;
    }
  | { kind: "personal" };

export function communicationFooter(communication: EmailCommunication) {
  switch (communication.kind) {
    case "personal":
      return "This message was sent personally by a member of IOIO Lab Staff. You may reply directly to this email.";
    case "automatic-with-note":
      return communication.replies
        ? "This notification was automatically generated and includes a personal message from IOIO Lab Staff. You may reply to the monitored laboratory mailbox."
        : "This notification was automatically generated and includes a personal message from IOIO Lab Staff. Please do not reply directly to this notification.";
    case "automatic":
      return "This is an automatically generated email from IOIO Lab. Please do not reply to this message.";
  }
}

export function removePlaceholderContact(value: string) {
  return value
    .replace(/^[ \t]*Contact:[ \t]*support@example\.invalid[ \t]*$/gimu, "")
    .replace(/support@example\.invalid/giu, "");
}

const entities: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeEmailHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => entities[character]);
}

export function cleanEmailSubject(subject: string) {
  // eslint-disable-next-line no-control-regex -- single-line email subjects cannot carry control characters
  return subject.replace(/[\u0000-\u001f\u007f]+/gu, " ").trim();
}

function httpUrl(value: string) {
  try {
    const url = new URL(value);
    if (/^https?:$/u.test(url.protocol) && !url.username && !url.password) {
      return url.href;
    }
  } catch {
    // Invalid URLs do not become clickable links.
  }
  return null;
}

function formatMessageText(value: string) {
  return value
    .split(/(https?:\/\/[^\s<>"']+)/gu)
    .map((part, index) => {
      const url = index % 2 ? httpUrl(part) : null;
      const label = escapeEmailHtml(part).replace(/\r?\n/gu, "<br>");
      return url
        ? `<a href="${escapeEmailHtml(url)}" style="color:${
            ioioBrand[800]
          };word-break:break-word">${label}</a>`
        : label;
    })
    .join("");
}

/** Shared layout for workspace notifications, previews, and plain-text mail. */
export function renderEmailMessage({
  subject,
  body,
  origin,
  footer,
  communication = { kind: "automatic" },
  action,
  details,
}: {
  subject: string;
  body: string;
  origin: string;
  footer?: string | null;
  communication?: EmailCommunication;
  action?: { url: string; label: string };
  details?: readonly string[];
}) {
  const cleanSubject = cleanEmailSubject(subject);
  const logo = httpUrl(`${origin}${IOIO_LOGO_WHITE_PATH}`);
  const actionUrl = action && httpUrl(action.url);
  const message = body.trim();
  const context = details?.filter(Boolean).join("\n") ?? "";
  const notice = communicationFooter(communication);
  const note =
    communication.kind === "automatic-with-note" ? communication.note : null;
  const signature = [
    footer ? removePlaceholderContact(footer).trim() : "",
    notice,
  ]
    .filter(Boolean)
    .join("\n");
  const paragraphs = message
    .split(/(?:\r?\n){2,}/gu)
    .map(
      (paragraph) =>
        `<p style="margin:0 0 16px">${formatMessageText(paragraph)}</p>`
    )
    .join("");
  const text = [
    message,
    context,
    note ? `Message from ${note.author} (IOIO Lab Staff):\n${note.body}` : "",
    actionUrl ? `${action?.label}: ${actionUrl}` : "",
    signature,
  ]
    .filter(Boolean)
    .join("\n\n");
  const html = `<!doctype html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeEmailHtml(
    cleanSubject
  )}</title></head>
<body style="margin:0;padding:0;background:#f8f7f6;color:#242124;font:16px/1.55 Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:20px 12px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#fff;border:1px solid #e8e3e3">
<tr><td style="padding:20px 24px;background:${
    ioioBrand.DEFAULT
  };color:#fff;font-size:20px;font-weight:bold">${
    logo
      ? `<img src="${escapeEmailHtml(
          logo
        )}" alt="IOIO Lab" width="128" style="display:block;width:128px;max-width:100%;height:auto;border:0">`
      : "IOIO Lab"
  }</td></tr>
<tr><td style="padding:24px;overflow-wrap:anywhere;word-break:break-word"><h1 style="font-size:23px;line-height:1.28;margin:0 0 20px">${escapeEmailHtml(
    cleanSubject
  )}</h1>${paragraphs}
${
  note
    ? `<div style="background:${
        ioioBrand[50]
      };padding:14px;margin-bottom:16px"><strong>Message from ${escapeEmailHtml(
        note.author
      )} (IOIO Lab Staff)</strong><p style="margin-bottom:0">${formatMessageText(
        note.body
      )}</p></div>`
    : ""
}
${
  context
    ? `<p style="margin:0 0 20px;padding:12px;background:#f8f7f6">${formatMessageText(
        context
      )}</p>`
    : ""
}
${
  actionUrl
    ? `<p style="margin:0 0 10px"><a href="${escapeEmailHtml(
        actionUrl
      )}" style="display:inline-block;background:${
        ioioBrand.DEFAULT
      };color:#fff;padding:11px 16px;border-radius:4px;text-decoration:none;font-weight:bold">${escapeEmailHtml(
        action?.label ?? ""
      )}</a></p>`
    : ""
}
</td></tr><tr><td style="padding:16px 24px;border-top:1px solid #e8e3e3;color:#555;font-size:13px"><strong>IOIO Lab</strong>${
    signature ? `<br>${formatMessageText(signature)}` : ""
  }</td></tr></table>
</td></tr></table></body></html>`;
  return {
    subject: removePlaceholderContact(cleanSubject),
    text: removePlaceholderContact(text),
    html: removePlaceholderContact(html),
  };
}

/** Apply the shared communication notice to a prepared legacy body as well. */
export function finalizeEmailMessage({
  subject,
  text,
  html,
  origin,
  communication = { kind: "automatic" },
}: {
  subject: string;
  text: string;
  html?: string;
  origin: string;
  communication?: EmailCommunication;
}) {
  if (!html)
    return renderEmailMessage({ subject, body: text, origin, communication });
  const notice = communicationFooter(communication);
  return {
    subject: removePlaceholderContact(cleanEmailSubject(subject)),
    text: removePlaceholderContact(
      text.includes(notice) ? text : `${text.trim()}\n\n${notice}`
    ),
    html: removePlaceholderContact(
      html.includes(notice)
        ? html
        : html.replace(
            /(<\/body>|<\/html>|$)/iu,
            `<p style="margin:16px;color:#555;font-size:13px">${notice}</p>$1`
          )
    ),
  };
}
