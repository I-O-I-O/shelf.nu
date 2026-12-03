// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "~/database/db.server";
import { EMAIL_TEMPLATE_DEFINITIONS } from "./definitions";
import { sampleEmailValues } from "./samples";
import {
  getResolvedEmailTemplate,
  renderWorkspaceEmail,
  saveEmailTemplate,
  validateEmailTemplate,
} from "./service.server";

// why: template tests cover persistence boundaries without a live workspace database.
vi.mock("~/database/db.server", () => ({
  db: { emailTemplate: { findUnique: vi.fn(), upsert: vi.fn() } },
}));

describe("workspace email rendering", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each(EMAIL_TEMPLATE_DEFINITIONS.filter(({ editable }) => editable))(
    "renders the $name default with all variables, a footer and plain text",
    ({ key, subject, body }) => {
      validateEmailTemplate(key, subject, body);
      const values = sampleEmailValues("IOIO Lab");
      const message = renderWorkspaceEmail({
        key,
        values,
        footer: "Return equipment at the lab desk.",
      });
      expect(message.subject).not.toContain("{{");
      expect(message.text).toContain("Alex Student");
      expect(message.html).toContain("ioio-logo-white.png");
      expect(message.html).toContain("Return equipment at the lab desk.");
      expect(message.text).toContain("Return equipment at the lab desk.");
    }
  );

  it("preserves customized text while escaping hostile HTML and rejecting unsupported tokens", () => {
    const key = "booking_reservation";
    const template = {
      subject: "Workshop {{bookingName}}",
      body: "<img onerror=alert(1)>\n\nHi {{displayName}}",
    };
    const message = renderWorkspaceEmail({
      key,
      template,
      values: { ...sampleEmailValues("IOIO Lab"), displayName: "<Alex>" },
    });
    expect(message.text).toContain("Hi <Alex>");
    expect(message.html).toContain("Hi &lt;Alex&gt;");
    expect(message.html).not.toContain("<img onerror");
    expect(() =>
      validateEmailTemplate(key, "Subject", "{{not_provided}}")
    ).toThrow();
    expect(() =>
      validateEmailTemplate(key, "Subject", "{{displayName")
    ).toThrow();
  });

  it("honors a disabled legacy template even when the saved variables are invalid", async () => {
    const override = {
      subject: "{{oldField}}",
      body: "Old body",
      enabled: false,
    };
    vi.mocked(db.emailTemplate.findUnique).mockResolvedValueOnce(
      override as never
    );
    await expect(
      getResolvedEmailTemplate("team-1", "ready_for_pickup")
    ).resolves.toEqual(override);
    vi.mocked(db.emailTemplate.findUnique).mockResolvedValueOnce({
      ...override,
      enabled: true,
    } as never);
    await expect(
      getResolvedEmailTemplate("team-1", "ready_for_pickup")
    ).resolves.toBeNull();
  });

  it("rejects malformed configuration before it reaches persistence", async () => {
    await expect(
      saveEmailTemplate({
        organizationId: "team-1",
        key: "ready_for_pickup",
        name: "Ready for pickup",
        subject: "Ready\nBcc: other@example.test",
        body: "Hello",
        enabled: true,
      })
    ).rejects.toMatchObject({ status: 400 });
    expect(db.emailTemplate.upsert).not.toHaveBeenCalled();
  });
});
