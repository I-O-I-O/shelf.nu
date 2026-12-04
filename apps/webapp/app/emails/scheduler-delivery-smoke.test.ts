// @vitest-environment node
import { setTimeout as delay } from "node:timers/promises";
import { expect, it, vi } from "vitest";
import { transporter } from "~/emails/transporter.server";
import { BOOKING_SCHEDULER_EVENTS_ENUM } from "~/modules/booking/constants";
import { registerBookingWorkers } from "~/modules/booking/worker.server";
import type * as EnvModule from "~/utils/env";
import { init, QueueNames, scheduler } from "~/utils/scheduler.server";
import { registerEmailWorkers } from "./email.worker.server";

// why: a dedicated, opt-in loopback database exercises pg-boss without reaching a deployed database.
vi.mock("~/utils/env", async (importOriginal) => ({
  ...(await importOriginal<typeof EnvModule>()),
  DATABASE_URL: process.env.IOIO_PGBOSS_SMOKE_URL ?? "",
}));
// why: verify the real delivery worker without making any SMTP connections.
vi.mock("~/emails/transporter.server", () => ({
  transporter: { sendMail: vi.fn().mockResolvedValue({}) },
}));
// why: only pg-boss tables exist in the disposable DB. Supply a synthetic
// workspace fixture to the booking worker's domain reads, with no live assets.
vi.mock("~/database/db.server", () => ({
  db: {
    booking: {
      findFirstOrThrow: vi.fn().mockResolvedValue({
        id: "booking-smoke",
        organizationId: "team-smoke",
        name: "Camera kit",
        status: "RESERVED",
        from: new Date("2099-06-08T12:00:00Z"),
        to: new Date("2099-06-15T12:00:00Z"),
        _count: { bookingAssets: 1 },
        organization: { name: "IOIO Lab" },
        custodianUser: {
          id: "student-smoke",
          email: "student@example.test",
          firstName: "Alex",
        },
      }),
    },
    bookingSettings: {
      upsert: vi.fn().mockResolvedValue({ alwaysNotifyTeamMembers: [] }),
    },
    userEmailPreference: { findUnique: vi.fn().mockResolvedValue(null) },
    emailTemplate: { findUnique: vi.fn().mockResolvedValue(null) },
  },
}));

it.skipIf(!process.env.IOIO_PGBOSS_SMOKE_URL)(
  "dispatches delayed email and booking reminder jobs through pg-boss with mocked SMTP",
  async () => {
    const url = new URL(process.env.IOIO_PGBOSS_SMOKE_URL!);
    expect(url.hostname).toBe("127.0.0.1");
    expect(url.pathname).toBe("/ioio_email_smoke");
    await init();
    try {
      const due = new Date(Date.now() + 200);
      await scheduler.sendAfter(
        QueueNames.emailQueue,
        {
          to: "lab@example.test",
          subject: "Scheduled equipment return reminder",
          text: "Camera kit is due tomorrow.",
        },
        {},
        due
      );
      await scheduler.sendAfter(
        QueueNames.bookingQueue,
        {
          id: "booking-smoke",
          eventType: BOOKING_SCHEDULER_EVENTS_ENUM.checkoutReminder,
          hints: { locale: "en-US", timeZone: "UTC" },
        },
        {},
        due
      );
      expect(transporter.sendMail).not.toHaveBeenCalled();
      await delay(350);
      await Promise.all([registerEmailWorkers(), registerBookingWorkers()]);
      await vi.waitFor(
        () => {
          expect(transporter.sendMail).toHaveBeenCalledWith(
            expect.objectContaining({
              to: "lab@example.test",
              subject: "Scheduled equipment return reminder",
              html: expect.stringContaining("Camera kit is due tomorrow."),
            })
          );
          expect(transporter.sendMail).toHaveBeenCalledWith(
            expect.objectContaining({
              to: "student@example.test",
              subject: "Borrowing reminder: Camera kit",
              html: expect.stringContaining("Camera kit"),
            })
          );
          expect(transporter.sendMail).toHaveBeenCalledTimes(2);
        },
        { timeout: 10000 }
      );
    } finally {
      await scheduler.stop();
    }
  },
  20000
);
