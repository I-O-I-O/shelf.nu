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
        ? `<a href="${escapeEmailHtml(
            url
          )}" style="color:#9f1239;word-break:break-word">${label}</a>`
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
  contact,
  action,
  details,
}: {
  subject: string;
  body: string;
  origin: string;
  footer?: string | null;
  contact?: string | null;
  action?: { url: string; label: string };
  details?: readonly string[];
}) {
  const cleanSubject = cleanEmailSubject(subject);
  const logo = httpUrl(`${origin}/static/images/ioio-logo-white.png`);
  const actionUrl = action && httpUrl(action.url);
  const message = body.trim();
  const context = details?.filter(Boolean).join("\n") ?? "";
  const signature = [footer?.trim(), contact ? `Contact: ${contact}` : ""]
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
<tr><td style="padding:20px 24px;background:#9f1239;color:#fff;font-size:20px;font-weight:bold">${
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
      )}" style="display:inline-block;background:#9f1239;color:#fff;padding:11px 16px;border-radius:4px;text-decoration:none;font-weight:bold">${escapeEmailHtml(
        action?.label ?? ""
      )}</a></p>`
    : ""
}
</td></tr><tr><td style="padding:16px 24px;border-top:1px solid #e8e3e3;color:#555;font-size:13px"><strong>IOIO Lab</strong>${
    signature ? `<br>${formatMessageText(signature)}` : ""
  }</td></tr></table>
</td></tr></table></body></html>`;
  return { subject: cleanSubject, text, html };
}
