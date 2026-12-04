import { BookingStatus } from "@prisma/client";
import { db } from "~/database/db.server";
import { sendEmail } from "~/emails/mail.server";
import { shouldSendOptionalEmail } from "~/modules/email-preferences/service.server";
import type * as WorkspaceEmailTemplates from "~/modules/email-templates/service.server";
import { getResolvedEmailTemplate } from "~/modules/email-templates/service.server";
import { Logger } from "~/utils/logger";
import { scheduler } from "~/utils/scheduler.server";
import { BOOKING_SCHEDULER_EVENTS_ENUM } from "./constants";
import type * as BookingEmailHelpers from "./email-helpers";
import { getBookingNotificationRecipients } from "./notification-recipients.server";
import {
  createStatusTransitionNote,
  scheduleExpiryArchiveJob,
} from "./service.server";
import type { SchedulerData } from "./types";
import { registerBookingWorkers } from "./worker.server";
import { recordEvent } from "../activity-event/service.server";

// @vitest-environment node

// why: testing worker handlers without executing actual database operations
vitest.mock("~/database/db.server", () => ({
  db: {
    booking: {
      findFirstOrThrow: vitest.fn(),
      findUnique: vitest.fn().mockResolvedValue(null),
      update: vitest.fn().mockResolvedValue({}),
    },
    bookingSettings: {
      findUnique: vitest.fn().mockResolvedValue(null),
    },
  },
}));

// why: preventing actual job scheduling during tests
vitest.mock("~/utils/scheduler.server", () => ({
  scheduler: {
    work: vitest.fn(),
    cancel: vitest.fn(),
    sendAfter: vitest.fn(),
  },
  QueueNames: {
    bookingQueue: "booking-queue",
  },
}));

// why: avoiding actual status transition note creation during worker tests
vitest.mock("./service.server", () => ({
  createStatusTransitionNote: vitest.fn().mockResolvedValue(undefined),
  scheduleNextBookingJob: vitest.fn().mockResolvedValue(undefined),
  scheduleExpiryArchiveJob: vitest.fn().mockResolvedValue(undefined),
}));

// why: avoiding actual booking note creation during worker tests
vitest.mock("../booking-note/service.server", () => ({
  createSystemBookingNote: vitest.fn().mockResolvedValue({}),
}));

// why: asserting the BOOKING_ARCHIVED activity event without touching the DB
vitest.mock("../activity-event/service.server", () => ({
  recordEvent: vitest.fn().mockResolvedValue(undefined),
}));

// why: preventing actual email template rendering during tests
vitest.mock("~/emails/bookings-updates-template", () => ({
  bookingUpdatesTemplateString: vitest.fn().mockResolvedValue("<html></html>"),
}));

// why: preventing actual email sending during tests
vitest.mock("~/emails/mail.server", () => ({
  sendEmail: vitest.fn(),
}));

// why: isolate the return-reminder dispatch while retaining the actual checkout/overdue renderer.
vitest.mock("./email-helpers", async (importOriginal) => ({
  ...(await importOriginal<typeof BookingEmailHelpers>()),
  sendCheckinReminder: vitest.fn().mockResolvedValue(undefined),
}));

// why: supply booking recipients, workspace overrides, and preferences without a live database.
vitest.mock("./notification-recipients.server", () => ({
  getBookingNotificationRecipients: vitest.fn(),
}));
vitest.mock(
  "~/modules/email-templates/service.server",
  async (importOriginal) => ({
    ...(await importOriginal<typeof WorkspaceEmailTemplates>()),
    getResolvedEmailTemplate: vitest.fn(),
  })
);
vitest.mock("~/modules/email-preferences/service.server", () => ({
  shouldSendOptionalEmail: vitest.fn(),
}));

// why: preventing actual markdoc wrapper execution during tests
vitest.mock("~/utils/markdoc-wrappers", () => ({
  wrapBookingStatusForNote: vitest.fn().mockReturnValue("[STATUS]"),
}));

// why: preventing actual date utility execution during tests
vitest.mock("~/utils/date-fns", () => ({
  getTimeRemainingMessage: vitest.fn().mockReturnValue("1 hour"),
}));

// why: spying on Logger to verify logging behavior without side effects
vitest.mock("~/utils/logger", () => ({
  Logger: {
    warn: vitest.fn(),
    info: vitest.fn(),
    error: vitest.fn(),
  },
}));

// why: preventing ShelfError from interfering with test assertions
vitest.mock("~/utils/error", () => ({
  ShelfError: class ShelfError extends Error {
    constructor(opts: {
      cause: unknown;
      message: string;
      [key: string]: unknown;
    }) {
      super(opts.message);
    }
  },
}));

/**
 * Helper to register workers and extract the auto-archive handler.
 * Since handlers are internal (not exported), we invoke them via
 * the callback registered with scheduler.work.
 */
async function getWorkerHandler(): Promise<
  (job: { data: SchedulerData; id?: string }) => Promise<void>
> {
  await registerBookingWorkers();
  // scheduler.work is called with (queueName, callback)
  const workMock = scheduler.work as ReturnType<typeof vitest.fn>;
  const callback = workMock.mock.calls[0][1];
  return callback;
}

describe("autoArchiveHandler", () => {
  let workerHandler: (job: { data: SchedulerData }) => Promise<void>;

  beforeAll(async () => {
    workerHandler = await getWorkerHandler();
  });

  beforeEach(() => {
    vitest.clearAllMocks();
  });

  const mockJob = {
    data: {
      id: "booking-1",
      hints: { timeZone: "UTC", locale: "en-US" },
      eventType: BOOKING_SCHEDULER_EVENTS_ENUM.autoArchiveHandler,
    },
  };

  it("should archive a COMPLETE booking", async () => {
    const mockBooking = {
      id: "booking-1",
      status: BookingStatus.COMPLETE,
      custodianUserId: "user-1",
      organizationId: "org-1",
    };

    //@ts-expect-error missing vitest type
    db.booking.findUnique.mockResolvedValue(mockBooking);
    //@ts-expect-error missing vitest type
    db.bookingSettings.findUnique.mockResolvedValue({
      autoArchiveBookings: true,
    });
    //@ts-expect-error missing vitest type
    db.booking.update.mockResolvedValue({
      ...mockBooking,
      status: BookingStatus.ARCHIVED,
    });

    await workerHandler(mockJob);

    expect(db.booking.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "booking-1", status: BookingStatus.COMPLETE },
        data: expect.objectContaining({
          status: BookingStatus.ARCHIVED,
          autoArchivedAt: expect.any(Date),
        }),
      })
    );
    expect(createStatusTransitionNote).toHaveBeenCalledWith({
      bookingId: "booking-1",
      organizationId: "org-1",
      fromStatus: BookingStatus.COMPLETE,
      toStatus: BookingStatus.ARCHIVED,
      custodianUserId: "user-1",
    });
    expect(Logger.info).toHaveBeenCalledWith("Auto-archived booking booking-1");
  });

  it("should skip when booking not found", async () => {
    //@ts-expect-error missing vitest type
    db.booking.findUnique.mockResolvedValue(null);

    await workerHandler(mockJob);

    expect(Logger.warn).toHaveBeenCalledWith(
      expect.stringContaining("not found")
    );
    expect(db.booking.update).not.toHaveBeenCalled();
  });

  it("should skip when booking is no longer COMPLETE", async () => {
    //@ts-expect-error missing vitest type
    db.booking.findUnique.mockResolvedValue({
      id: "booking-1",
      status: BookingStatus.ARCHIVED,
      custodianUserId: "user-1",
      organizationId: "org-1",
    });

    await workerHandler(mockJob);

    expect(Logger.info).toHaveBeenCalledWith(
      expect.stringContaining("no longer COMPLETE")
    );
    expect(db.booking.update).not.toHaveBeenCalled();
  });

  it("should skip when auto-archive is disabled for org", async () => {
    //@ts-expect-error missing vitest type
    db.booking.findUnique.mockResolvedValue({
      id: "booking-1",
      status: BookingStatus.COMPLETE,
      custodianUserId: "user-1",
      organizationId: "org-1",
    });
    //@ts-expect-error missing vitest type
    db.bookingSettings.findUnique.mockResolvedValue({
      autoArchiveBookings: false,
    });

    await workerHandler(mockJob);

    expect(Logger.info).toHaveBeenCalledWith(
      expect.stringContaining("disabled for organization")
    );
    expect(db.booking.update).not.toHaveBeenCalled();
  });

  it("should skip on concurrent modification", async () => {
    //@ts-expect-error missing vitest type
    db.booking.findUnique.mockResolvedValue({
      id: "booking-1",
      status: BookingStatus.COMPLETE,
      custodianUserId: "user-1",
      organizationId: "org-1",
    });
    //@ts-expect-error missing vitest type
    db.bookingSettings.findUnique.mockResolvedValue({
      autoArchiveBookings: true,
    });
    //@ts-expect-error missing vitest type
    db.booking.update.mockRejectedValue(new Error("concurrent modification"));

    await workerHandler(mockJob);

    expect(Logger.info).toHaveBeenCalledWith(
      expect.stringContaining("modified concurrently")
    );
  });

  it("should handle errors gracefully", async () => {
    //@ts-expect-error missing vitest type
    db.booking.findUnique.mockRejectedValue(new Error("DB connection error"));

    await workerHandler(mockJob);

    expect(Logger.error).toHaveBeenCalled();
  });
});

describe("autoArchiveExpiredHandler", () => {
  let workerHandler: (job: { data: SchedulerData }) => Promise<void>;

  beforeAll(async () => {
    workerHandler = await getWorkerHandler();
  });

  beforeEach(() => {
    vitest.clearAllMocks();
  });

  const mockJob = {
    data: {
      id: "booking-1",
      hints: { timeZone: "UTC", locale: "en-US" },
      eventType: BOOKING_SCHEDULER_EVENTS_ENUM.autoArchiveExpiredHandler,
    },
  };

  const pastReservedBooking = {
    id: "booking-1",
    status: BookingStatus.RESERVED,
    to: new Date("2020-01-01T00:00:00Z"),
    custodianUserId: "user-1",
    organizationId: "org-1",
  };

  it("archives a past-due RESERVED booking and flags it as never-checked-in", async () => {
    //@ts-expect-error missing vitest type
    db.booking.findUnique.mockResolvedValue(pastReservedBooking);
    //@ts-expect-error missing vitest type
    db.bookingSettings.findUnique.mockResolvedValue({
      autoArchiveExpiredReservations: true,
      autoArchiveDays: 2,
    });
    //@ts-expect-error missing vitest type
    db.booking.update.mockResolvedValue({
      ...pastReservedBooking,
      status: BookingStatus.ARCHIVED,
    });

    await workerHandler(mockJob);

    expect(db.booking.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "booking-1", status: BookingStatus.RESERVED },
        data: expect.objectContaining({
          status: BookingStatus.ARCHIVED,
          archivedWithoutCheckin: true,
          autoArchivedAt: expect.any(Date),
        }),
      })
    );
    expect(createStatusTransitionNote).toHaveBeenCalledWith({
      bookingId: "booking-1",
      organizationId: "org-1",
      fromStatus: BookingStatus.RESERVED,
      toStatus: BookingStatus.ARCHIVED,
      custodianUserId: "user-1",
    });
    expect(Logger.info).toHaveBeenCalledWith(
      "Auto-archived expired reservation booking-1"
    );
    // Parity with the manual archiveBooking path: a semantic BOOKING_ARCHIVED
    // event is emitted so reports counting it also see auto-archived
    // reservations. System action → no human actor.
    expect(recordEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "BOOKING_ARCHIVED",
        entityType: "BOOKING",
        entityId: "booking-1",
        bookingId: "booking-1",
        organizationId: "org-1",
        actorUserId: null,
      })
    );
  });

  it("skips a booking that is no longer RESERVED (e.g. checked out)", async () => {
    //@ts-expect-error missing vitest type
    db.booking.findUnique.mockResolvedValue({
      ...pastReservedBooking,
      status: BookingStatus.ONGOING,
    });

    await workerHandler(mockJob);

    expect(db.bookingSettings.findUnique).not.toHaveBeenCalled();
    expect(db.booking.update).not.toHaveBeenCalled();
  });

  it("skips when the setting is disabled for the organization", async () => {
    //@ts-expect-error missing vitest type
    db.booking.findUnique.mockResolvedValue(pastReservedBooking);
    //@ts-expect-error missing vitest type
    db.bookingSettings.findUnique.mockResolvedValue({
      autoArchiveExpiredReservations: false,
      autoArchiveDays: 2,
    });

    await workerHandler(mockJob);

    expect(db.booking.update).not.toHaveBeenCalled();
  });

  it("reschedules (does not archive) when the end date + grace has not elapsed", async () => {
    //@ts-expect-error missing vitest type
    db.booking.findUnique.mockResolvedValue({
      ...pastReservedBooking,
      to: new Date("2999-01-01T00:00:00Z"),
    });
    //@ts-expect-error missing vitest type
    db.bookingSettings.findUnique.mockResolvedValue({
      autoArchiveExpiredReservations: true,
      autoArchiveDays: 2,
    });

    await workerHandler(mockJob);

    expect(db.booking.update).not.toHaveBeenCalled();
    // dedupe:false is load-bearing — the reschedule runs while this job is still
    // `active` and holds the per-booking singletonKey, so a keyed re-queue would
    // be dropped by pg-boss and the booking would never be auto-archived.
    expect(scheduleExpiryArchiveJob).toHaveBeenCalledWith(
      expect.objectContaining({ bookingId: "booking-1", dedupe: false })
    );
  });
});

describe("scheduled checkout and overdue mail", () => {
  const hints = { timeZone: "UTC", locale: "en-US" };
  const makeJob = (eventType: SchedulerData["eventType"]) => ({
    data: { id: "booking-1", hints, eventType },
  });

  beforeEach(() => {
    vitest.clearAllMocks();
    vitest.mocked(getResolvedEmailTemplate).mockResolvedValue(null);
    vitest.mocked(shouldSendOptionalEmail).mockResolvedValue(true);
    vitest.mocked(getBookingNotificationRecipients).mockResolvedValue([
      {
        userId: "student-1",
        email: "student@example.test",
        firstName: "Alex",
        lastName: "Student",
        reason: "custodian",
      },
    ] as never);
  });

  it("dispatches a branded reminder for a reserved booking and respects both controls", async () => {
    const run = await getWorkerHandler();
    const booking = {
      id: "booking-1",
      organizationId: "team-1",
      name: "Camera kit",
      status: BookingStatus.RESERVED,
      from: new Date("2099-06-08T12:00:00Z"),
      to: new Date("2099-06-15T12:00:00Z"),
      _count: { bookingAssets: 2 },
      organization: { name: "IOIO Lab", customEmailFooter: "Lab desk" },
    };
    vitest
      .mocked(db.booking.findFirstOrThrow)
      .mockResolvedValue(booking as never);
    const job = makeJob(BOOKING_SCHEDULER_EVENTS_ENUM.checkoutReminder);
    await run(job);
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "student@example.test",
        subject: "Borrowing reminder: Camera kit",
        html: expect.stringContaining("Lab desk"),
      })
    );
    vitest
      .mocked(getResolvedEmailTemplate)
      .mockResolvedValueOnce({ enabled: false } as never);
    await run(job);
    vitest.mocked(shouldSendOptionalEmail).mockResolvedValueOnce(false);
    await run(job);
    vitest.mocked(db.booking.findFirstOrThrow).mockResolvedValue({
      ...booking,
      status: BookingStatus.CANCELLED,
    } as never);
    await run(job);
    vitest.mocked(db.booking.findFirstOrThrow).mockResolvedValue({
      ...booking,
      activeSchedulerReference: "active-job",
    } as never);
    await run({ ...job, id: "superseded-job" });
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it("notifies an opted-in borrower after the due-date status transition", async () => {
    const run = await getWorkerHandler();
    vitest.mocked(db.booking.update).mockResolvedValue({
      id: "booking-1",
      organizationId: "team-1",
      name: "Camera kit",
      status: BookingStatus.OVERDUE,
      from: new Date("2025-06-01T10:00:00Z"),
      to: new Date("2025-06-02T10:00:00Z"),
      _count: { bookingAssets: 2 },
      organization: { name: "IOIO Lab" },
    } as never);
    await run(makeJob(BOOKING_SCHEDULER_EVENTS_ENUM.overdueHandler));
    expect(shouldSendOptionalEmail).toHaveBeenCalledWith(
      "student-1",
      "RETURN_REMINDER"
    );
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "student@example.test",
        subject: "Return overdue: Camera kit",
      })
    );
  });
});
