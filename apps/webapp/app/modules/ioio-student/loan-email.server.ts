import { db } from "~/database/db.server";
import { sendEmail } from "~/emails/mail.server";
import { shouldSendOptionalEmail } from "~/modules/email-preferences/service.server";
import {
  getEmailWorkspaceFooter,
  getResolvedEmailTemplate,
  renderWorkspaceEmail,
} from "~/modules/email-templates/service.server";
import { Logger } from "~/utils/logger";
import { resolveUserDisplayName } from "~/utils/user";
import { formatApprovalDate } from "./annual-access";

export async function sendLoanEmail({
  organizationId,
  userId,
  bookingId,
  key,
  dueDate,
  comment,
}: {
  organizationId: string;
  userId: string;
  bookingId: string;
  key:
    | "borrowing_confirmed"
    | "extension_requested"
    | "booking_extended"
    | "extension_rejected";
  dueDate?: Date | null;
  comment?: string | null;
}) {
  try {
    if (
      !(await shouldSendOptionalEmail(
        userId,
        key === "borrowing_confirmed"
          ? "BORROWING_CONFIRMATION"
          : "EXTENSION_UPDATE"
      ))
    )
      return;
    const template = await getResolvedEmailTemplate(organizationId, key);
    if (template?.enabled === false) return;
    const [borrower, booking, footer] = await Promise.all([
      db.user.findFirst({
        where: {
          id: userId,
          deletedAt: null,
          userOrganizations: { some: { organizationId } },
        },
        select: {
          firstName: true,
          lastName: true,
          displayName: true,
          email: true,
        },
      }),
      db.booking.findFirst({
        where: {
          id: bookingId,
          organizationId,
          OR: [
            { custodianUserId: userId },
            {
              custodianTeamMember: { organizationId, userId, deletedAt: null },
            },
          ],
        },
        select: { name: true, to: true },
      }),
      getEmailWorkspaceFooter(organizationId),
    ]);
    if (!borrower?.email || !booking) return;
    const ends = dueDate ?? booking.to;
    sendEmail({
      to: borrower.email,
      ...renderWorkspaceEmail({
        key,
        template,
        footer,
        values: {
          displayName: resolveUserDisplayName(borrower) || "there",
          bookingName: booking.name,
          endDate: ends
            ? formatApprovalDate(ends)
            : "the date shown in My Loans",
          staffComment: comment?.trim()
            ? `\n\nStaff note: ${comment.trim()}`
            : "",
        },
      }),
    });
  } catch (cause) {
    Logger.warn({
      event: "ioio_loan_email_failed",
      key,
      bookingId,
      cause,
    });
  }
}
