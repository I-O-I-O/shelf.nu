import { beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "~/database/db.server";
import { sendEmail } from "~/emails/mail.server";
import { shouldSendOptionalEmail } from "~/modules/email-preferences/service.server";
import { sendLoanEmail } from "./loan-email.server";

// why: use synthetic accounts and template rows without contacting a database.
vi.mock("~/database/db.server", () => ({
  db: {
    user: { findFirst: vi.fn() },
    booking: { findFirst: vi.fn() },
    organization: { findUnique: vi.fn() },
    emailTemplate: { findUnique: vi.fn() },
  },
}));
// why: exercise the notification without an SMTP connection.
vi.mock("~/emails/mail.server", () => ({ sendEmail: vi.fn() }));
// why: preferences ordinarily load a separate DB record.
vi.mock("~/modules/email-preferences/service.server", () => ({
  shouldSendOptionalEmail: vi.fn(),
}));

const base = {
  organizationId: "team-1",
  userId: "student-1",
  bookingId: "booking-1",
};

describe("loan notices", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(shouldSendOptionalEmail).mockResolvedValue(true);
    vi.mocked(db.user.findFirst).mockResolvedValue({
      displayName: "Alex",
      email: "student@example.test",
    } as never);
    vi.mocked(db.booking.findFirst).mockResolvedValue({
      name: "Camera kit",
      to: new Date("2026-09-20T12:00:00Z"),
    } as never);
    vi.mocked(db.organization.findUnique).mockResolvedValue({
      customEmailFooter: "Lab desk",
    } as never);
    vi.mocked(db.emailTemplate.findUnique).mockResolvedValue(null);
  });

  it.each([
    ["borrowing_confirmed", "Borrowing confirmed: Camera kit"],
    ["extension_requested", "Extension requested: Camera kit"],
    ["booking_extended", "Extension approved: Camera kit"],
    ["extension_rejected", "Extension declined: Camera kit"],
  ] as const)("sends %s to the scoped borrower", async (key, subject) => {
    await sendLoanEmail({ ...base, key });
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "student@example.test",
        subject,
        text: expect.stringContaining("Lab desk"),
      })
    );
    expect(db.booking.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "booking-1",
          organizationId: "team-1",
        }),
      })
    );
  });

  it("skips an opted-out borrower, a disabled template, and a missing scoped booking", async () => {
    vi.mocked(shouldSendOptionalEmail).mockResolvedValueOnce(false);
    await sendLoanEmail({ ...base, key: "extension_requested" });
    vi.mocked(db.emailTemplate.findUnique).mockResolvedValueOnce({
      enabled: false,
    } as never);
    await sendLoanEmail({ ...base, key: "extension_requested" });
    vi.mocked(db.booking.findFirst).mockResolvedValueOnce(null);
    await sendLoanEmail({ ...base, key: "extension_requested" });
    expect(sendEmail).not.toHaveBeenCalled();
  });
});
