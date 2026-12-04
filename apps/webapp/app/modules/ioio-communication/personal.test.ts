import { expect, it } from "vitest";
import { communicationFooter, renderEmailMessage } from "~/emails/message";
import { renderStaffMessage } from "./personal";

const origin = "https://ioio.example.test";

it("renders an individual staff email safely and includes the personal footer in both formats", () => {
  const personal = renderStaffMessage({
    subject: "Hello {{firstName}}",
    body: "Hi {{firstName}} <img onerror=alert(1)>",
    firstName: "Alex",
    origin,
  });
  expect(personal.subject).toBe("Hello Alex");
  expect(personal.html).toContain("&lt;img");
  expect(personal.html).not.toContain("<img onerror");
  expect(personal.html).toContain("#E4032E");
  for (const body of [personal.html, personal.text])
    expect(body).toContain(communicationFooter({ kind: "personal" }));
  expect(() =>
    renderStaffMessage({
      subject: "Hi {{email}}",
      body: "Hi",
      firstName: "Alex",
      origin,
    })
  ).toThrow();
});

it("separates staff notes from the notification and removes the placeholder in both formats", () => {
  const communication = {
    kind: "automatic-with-note",
    note: { author: "Sam <Staff>", body: "Ask at the lab desk." },
  } as const;
  const message = renderEmailMessage({
    origin,
    subject: "Invitation",
    body: "Use the invitation below.",
    footer: "Contact: support@example.invalid",
    communication,
    action: { label: "Accept the invite", url: origin + "/accept" },
  });
  expect(message.html).toContain("Sam &lt;Staff&gt; (IOIO Lab Staff)");
  expect(message.text).toContain("Sam <Staff> (IOIO Lab Staff)");
  for (const body of [message.html, message.text]) {
    expect(body).toContain(communicationFooter(communication));
    expect(body).not.toContain("support@example.invalid");
  }
  expect(message.html.match(/#E4032E/gu)).toHaveLength(2);
});

it("meets AA contrast for the official red and white", () => {
  const luminance = [228, 3, 46]
    .map((channel) => {
      const s = channel / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    })
    .reduce(
      (sum, component, index) =>
        sum + component * [0.2126, 0.7152, 0.0722][index],
      0
    );
  expect(1.05 / (luminance + 0.05)).toBeGreaterThanOrEqual(4.5);
});
