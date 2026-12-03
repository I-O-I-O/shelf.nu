import { db } from "~/database/db.server";
import { sendEmail } from "~/emails/mail.server";
import type { BookingForEmail } from "~/emails/types";
import { shouldSendOptionalEmail } from "~/modules/email-preferences/service.server";
import {
  getResolvedEmailTemplate,
  renderWorkspaceEmail,
} from "~/modules/email-templates/service.server";
import {
  formatPickupHours,
  IOIO_OPENING_HOURS_GUIDANCE,
} from "~/modules/ioio-staff/preparation";
import { getWorkingHoursForOrganization } from "~/modules/working-hours/service.server";
import type { ClientHint } from "~/utils/client-hints";
import { getTimeRemainingMessage } from "~/utils/date-fns";
import type { ResolvedFormatPrefs } from "~/utils/date-format";
import { formatDate, resolveFormatPrefs } from "~/utils/date-format";
import { SERVER_URL } from "~/utils/env";
import { ShelfError } from "~/utils/error";
import { Logger } from "~/utils/logger";
import { BOOKING_INCLUDE_FOR_EMAIL } from "./constants";
import {
  getBookingNotificationRecipients,
  type NotificationRecipient,
} from "./notification-recipients.server";

export function renderBookingNotification({
  key,
  template,
  booking,
  recipient,
  prefs,
  values,
  details,
  hideViewButton,
}: {
  key: string;
  template: Awaited<ReturnType<typeof getResolvedEmailTemplate>>;
  booking: BookingForEmail;
  recipient: Pick<
    NotificationRecipient,
    "email" | "firstName" | "lastName" | "reason"
  >;
  prefs: ResolvedFormatPrefs;
  values?: Record<string, string | number>;
  details?: readonly string[];
  hideViewButton?: boolean;
}) {
  const startDate = booking.from
    ? formatDate(booking.from, prefs, { includeTime: true })
    : "";
  const endDate = booking.to
    ? formatDate(booking.to, prefs, { includeTime: true })
    : "";
  const bookingUrl =
    recipient.reason === "custodian"
      ? `${SERVER_URL}/ioio/loans`
      : `${SERVER_URL}/bookings/${booking.id}?orgId=${encodeURIComponent(
          booking.organizationId
        )}`;
  return renderWorkspaceEmail({
    key,
    template,
    footer: booking.organization.customEmailFooter,
    bookingUrl: hideViewButton ? undefined : bookingUrl,
    hideAction: hideViewButton,
    details,
    values: {
      displayName:
        [recipient.firstName, recipient.lastName].filter(Boolean).join(" ") ||
        recipient.email,
      bookingName: booking.name,
      assetCount: booking._count.bookingAssets,
      startDate,
      endDate,
      dueDate: endDate,
      bookingUrl,
      organizationName: booking.organization.name,
      ...values,
    },
  });
}

type BasicEmailContentArgs = {
  bookingName: string;
  assetsCount: number;
  custodian: string;
  from: Date;
  to: Date;
  bookingId: string;
  /** Resolved formatting prefs — recipient's for the fan-out, actor's elsewhere. */
  prefs: ResolvedFormatPrefs;
  customEmailFooter?: string | null;
};

/**
 * THis is the base content of the bookings related emails.
 * We always provide some general info so this function standardizes that.
 */
export const baseBookingTextEmailContent = ({
  bookingName,
  custodian,
  from,
  to,
  bookingId,
  assetsCount,
  emailContent,
  prefs,
  customEmailFooter,
}: BasicEmailContentArgs & { emailContent: string }) => {
  const fromDate = formatDate(from, prefs, { includeTime: true });
  const toDate = formatDate(to, prefs, { includeTime: true });
  return `Howdy,

${emailContent}

${bookingName} | ${assetsCount} assets

Custodian: ${custodian}
From: ${fromDate}
To: ${toDate}

To view the booking, follow the link below:
${SERVER_URL}/bookings/${bookingId}
${customEmailFooter ? `\n---\n${customEmailFooter}` : ""}
Thanks,
IOIO Lab Staff
`;
};

/**
 * This is the content of the email sent to the custodian when a booking
 * is reserved.
 *
 * Phase 3d (Book-by-Model): when the booking has outstanding
 * `BookingModelRequest` rows, the plain-text email appends a
 * "Requested models" block that mirrors the HTML template. The list is
 * omitted when empty so the plain-text output stays identical for
 * bookings that don't use model-level reservations.
 *
 * @param args.modelRequests - Optional list of `{ quantity, modelName }`
 *   rows. Must be pre-filtered so only entries with `quantity > 0`
 *   reach this helper.
 */
export const assetReservedEmailContent = ({
  modelRequests,
  ...args
}: BasicEmailContentArgs & {
  modelRequests?: { quantity: number; modelName: string }[];
}) => {
  const modelRequestsBlock =
    modelRequests && modelRequests.length > 0
      ? `\n\nRequested models:\n${modelRequests
          .map((req) => `- ${req.quantity} × ${req.modelName}`)
          .join("\n")}`
      : "";

  return baseBookingTextEmailContent({
    ...args,
    emailContent: `Booking reservation for ${args.custodian}.${modelRequestsBlock}`,
  });
};

/**
 * This is the content of the email sent to the custodian when a booking is checked out.
 */
export const checkoutReminderEmailContent = (args: BasicEmailContentArgs) =>
  baseBookingTextEmailContent({
    ...args,
    emailContent: `Your booking is due for checkout in ${getTimeRemainingMessage(
      new Date(args.from),
      new Date()
    )}.`,
  });

/**
 * This is the content of the email sent to the custodian when a booking is checked in.
 */

export const checkinReminderEmailContent = (
  args: BasicEmailContentArgs & { ioioReturnReminder?: boolean }
) =>
  baseBookingTextEmailContent({
    ...args,
    emailContent: args.ioioReturnReminder
      ? `Please return your equipment by ${formatDate(args.to, args.prefs, {
          includeTime: false,
        })}. If you need more time, request an extension from Staff. Check IOIO opening hours before returning.`
      : `Your booking is due for checkin in ${getTimeRemainingMessage(
          new Date(args.to),
          new Date()
        )}.`,
  });

/**
 * Sends a check-in reminder email to all resolved notification recipients.
 *
 * Unlike the original implementation (which sent only to the custodian),
 * this function now resolves the full recipient list via
 * `getBookingNotificationRecipients()` and sends a personalized email
 * to each recipient with their specific reason footer.
 *
 * Called from the `checkinReminder` scheduled job handler in
 * `worker.server.ts`, which handles the booking status guard.
 *
 * @param booking - The booking with all email-required relations included
 * @param assetCount - Number of assets in the booking (for display)
 * @param hints - Client hints for date/time formatting
 * @param organizationId - Used to resolve org-level notification settings
 */
export async function sendCheckinReminder(
  booking: BookingForEmail,
  _assetCount: number,
  hints: ClientHint,
  organizationId: string,
  _options: { ioioReturnReminder?: boolean } = {}
) {
  const recipients = await getBookingNotificationRecipients({
    booking,
    eventType: "CHECKIN_REMINDER",
    organizationId,
    isScheduledJob: true, // Don't exclude editor for scheduled reminders
  });

  if (recipients.length === 0) return;

  const customTemplate = await getResolvedEmailTemplate(
    organizationId,
    "booking_checkin_reminder"
  );
  if (customTemplate?.enabled === false) return;
  const ioioOpeningHours = await getIoioOpeningHours(organizationId);
  const unitNumber = booking.name.match(/(#[0-9]+)\b/u)?.[1];
  for (const recipient of recipients) {
    if (!(await shouldSendOptionalEmail(recipient.userId, "RETURN_REMINDER")))
      continue;
    const message = renderBookingNotification({
      key: "booking_checkin_reminder",
      template: customTemplate,
      booking,
      recipient,
      prefs: resolveFormatPrefs(recipient, hints),
      values: {
        itemName: booking.name.replace(/\s+#[0-9]+\b/u, ""),
        unitNumber: unitNumber ? ` ${unitNumber}` : "",
        ioioOpeningHours,
      },
    });
    sendEmail({ to: recipient.email, ...message });
  }
}

async function getIoioOpeningHours(organizationId: string) {
  const workingHours = await getWorkingHoursForOrganization(organizationId);
  const formatted = formatPickupHours(workingHours);
  return formatted.startsWith("See the IOIO Lab opening hours.")
    ? IOIO_OPENING_HOURS_GUIDANCE
    : `IOIO Lab opening hours: ${formatted}\n\n${IOIO_OPENING_HOURS_GUIDANCE}`;
}

/**
 * Booking is overdue
 *
 * This email gets sent when a booking is overdue
 */
export const overdueBookingEmailContent = (args: BasicEmailContentArgs) =>
  baseBookingTextEmailContent({
    ...args,
    emailContent: `You have passed the deadline for checking in your booking "${args.bookingName}".`,
  });

/**
 * Booking is completed
 *
 * This email gets sent when a booking is checked-in
 */
export const completedBookingEmailContent = (args: BasicEmailContentArgs) =>
  baseBookingTextEmailContent({
    ...args,
    emailContent: `Your booking has been completed: "${args.bookingName}".`,
  });

/**
 * Booking is deleted
 *
 * This email gets sent when a booking is checked-in
 */
export const deletedBookingEmailContent = (args: BasicEmailContentArgs) =>
  baseBookingTextEmailContent({
    ...args,
    emailContent: `Your booking has been deleted: "${args.bookingName}".`,
  });

/**
 * Booking is cancelled
 *
 * This email gets sent when a booking is cancelled
 */
export const cancelledBookingEmailContent = (
  args: BasicEmailContentArgs & { cancellationReason?: string }
) =>
  baseBookingTextEmailContent({
    ...args,
    emailContent: `Your booking has been cancelled: "${args.bookingName}".${
      args.cancellationReason ? `\n\nReason: ${args.cancellationReason}` : ""
    }`,
  });

/**
 * This is the content of the email sent to the custodian when a reserved
 * booking is reverted back to draft (e.g. an admin sends a reservation
 * request back for changes). The booking still exists — the recipient can
 * open it, adjust it and reserve it again.
 */
export const revertedToDraftEmailContent = (args: BasicEmailContentArgs) =>
  baseBookingTextEmailContent({
    ...args,
    emailContent: `Your booking reservation has been reverted to draft: "${args.bookingName}". You can review the booking, make changes and submit it again.`,
  });

/**
 * Booking is extended
 *
 * This email is sent when a booking's end date is extended.
 */
export function extendBookingEmailContent({
  oldToDate,
  ...args
}: BasicEmailContentArgs & { oldToDate: Date }) {
  const format = (date: Date) =>
    formatDate(date, args.prefs, { includeTime: true });

  return baseBookingTextEmailContent({
    ...args,
    emailContent: `You booking has been extended from ${format(
      oldToDate
    )} to ${format(args.to)}`,
  });
}

/**
 * Booking is updated
 *
 * This email is sent when a booking's fields or assets are modified.
 */
export const bookingUpdatedEmailContent = (
  args: BasicEmailContentArgs & { changes: string[] }
) =>
  baseBookingTextEmailContent({
    ...args,
    emailContent: `Your booking "${
      args.bookingName
    }" has been updated.\n\nChanges:\n${args.changes
      .map((c) => `- ${c}`)
      .join("\n")}`,
  });

/**
 * Sends a "Booking Updated" email to all resolved notification recipients.
 *
 * Resolves recipients via `getBookingNotificationRecipients()` with the
 * `UPDATE` event type, which excludes the editing user from the list.
 * Each recipient gets a personalized email with their reason footer.
 *
 * **Special case — custodian change:** When `oldCustodianEmail` is provided,
 * the old custodian may no longer appear in the resolved recipient list
 * (since they're no longer the booking's custodian). This function
 * explicitly checks and sends them a notification if they weren't already
 * included and aren't the editor.
 *
 * Skips sending entirely if `changes` is empty (no meaningful update).
 */
export async function sendBookingUpdatedEmail({
  bookingId,
  organizationId,
  userId,
  changes,
  hints,
  oldCustodianEmail,
}: {
  bookingId: string;
  organizationId: string;
  userId: string;
  changes: string[];
  hints: ClientHint;
  oldCustodianEmail?: string;
}) {
  try {
    if (changes.length === 0) return;

    const booking = await db.booking.findUnique({
      where: { id: bookingId, organizationId },
      include: BOOKING_INCLUDE_FOR_EMAIL,
    });

    if (!booking) return;

    const customTemplate = await getResolvedEmailTemplate(
      organizationId,
      "booking_updated"
    );
    if (customTemplate?.enabled === false) return;
    if (booking.status === "DRAFT" && !oldCustodianEmail) return;
    const recipients = await getBookingNotificationRecipients({
      booking,
      eventType: "UPDATE",
      organizationId,
      editorUserId: userId,
    });
    const details = ["Changes", ...changes];
    for (const recipient of recipients) {
      if (
        !(await shouldSendOptionalEmail(
          recipient.userId,
          "BORROWING_CONFIRMATION"
        ))
      )
        continue;
      sendEmail({
        to: recipient.email,
        ...renderBookingNotification({
          key: "booking_updated",
          template: customTemplate,
          booking,
          recipient,
          prefs: resolveFormatPrefs(recipient, hints),
          details,
        }),
      });
    }

    if (
      oldCustodianEmail &&
      !recipients.some(
        (recipient) =>
          recipient.email.toLowerCase() === oldCustodianEmail.toLowerCase()
      )
    ) {
      const previous = await db.user.findUnique({
        where: { email: oldCustodianEmail },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          dateFormat: true,
          timeFormat: true,
          weekStart: true,
          timeZone: true,
        },
      });
      if (
        previous?.id !== userId &&
        (!previous ||
          (await shouldSendOptionalEmail(
            previous.id,
            "BORROWING_CONFIRMATION"
          )))
      ) {
        sendEmail({
          to: oldCustodianEmail,
          ...renderBookingNotification({
            key: "booking_updated",
            template: customTemplate,
            booking,
            recipient: {
              email: oldCustodianEmail,
              firstName: previous?.firstName ?? null,
              lastName: previous?.lastName ?? null,
              reason: "custodian",
            },
            prefs: resolveFormatPrefs(previous, hints),
            details,
          }),
        });
      }
    }
  } catch (cause) {
    Logger.error(
      new ShelfError({
        cause,
        message: "Failed to send booking updated email",
        additionalData: { bookingId },
        label: "Booking",
      })
    );
  }
}
