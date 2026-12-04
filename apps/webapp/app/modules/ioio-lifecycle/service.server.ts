import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "~/database/db.server";
import { triggerEmail } from "~/emails/email.worker.server";
import { getSupabaseAdmin } from "~/integrations/supabase/client";
import { SERVER_URL } from "~/utils/env";
import { ShelfError } from "~/utils/error";
import { addCalendarMonths, inactivityDates } from "./policy";
import { renderInactivityWarning } from "./warning";

const selection = {
  id: true,
  email: true,
  createdAt: true,
  deletedAt: true,
  ioioLastCompanionActiveAt: true,
  ioioLastWebActiveAt: true,
  sso: true,
  customerId: true,
  skipSubscriptionCheck: true,
  profilePicture: true,
  roles: { select: { name: true } },
  organizations: { select: { id: true }, take: 1 },
  userOrganizations: { select: { organizationId: true, roles: true } },
  teamMembers: { select: { id: true, organizationId: true } },
  ioioLabTAAssignments: { select: { id: true }, take: 1 },
} satisfies Prisma.UserSelect;

type Candidate = Prisma.UserGetPayload<{ select: typeof selection }>;
type Connection = Parameters<Parameters<typeof db.$transaction>[0]>[0];

function observationStart() {
  const raw = process.env.IOIO_INACTIVITY_OBSERVED_FROM;
  const start = raw && /^\d{4}-\d{2}-\d{2}$/u.test(raw) ? new Date(raw) : null;
  if (
    !start ||
    !Number.isFinite(start.getTime()) ||
    start > new Date() ||
    start.toISOString().slice(0, 10) !== raw
  ) {
    throw new Error(
      "Set IOIO_INACTIVITY_OBSERVED_FROM to the UTC date activity collection began."
    );
  }
  return start;
}

async function assess(
  tx: Connection,
  user: Candidate,
  organizationId: string,
  observedFrom: Date
) {
  const reasons: string[] = [];
  if (
    user.deletedAt ||
    user.sso ||
    user.customerId ||
    user.skipSubscriptionCheck ||
    user.roles.some(({ name }) => name !== "USER") ||
    user.ioioLabTAAssignments.length
  )
    reasons.push("Protected or privileged account");
  if (
    user.userOrganizations.length !== 1 ||
    user.organizations.length ||
    user.teamMembers.some((member) => member.organizationId !== organizationId)
  )
    reasons.push("Other workspace membership, ownership, or dependency");
  if (
    !user.userOrganizations.some(
      (membership) =>
        membership.organizationId === organizationId &&
        membership.roles.length === 1 &&
        membership.roles[0] === "SELF_SERVICE"
    )
  )
    reasons.push("Student-only role required");
  if (user.profilePicture)
    reasons.push("Profile image needs separate retention review");
  if (
    !z.string().email().safeParse(user.email).success ||
    /\.(invalid|test|example)$/iu.test(user.email)
  )
    reasons.push("No usable warning address");

  const memberIds = user.teamMembers.map(({ id }) => id);
  const associatedBookings: Prisma.BookingWhereInput = {
    OR: [
      { creatorId: user.id },
      { custodianUserId: user.id },
      { custodianTeamMemberId: { in: memberIds } },
    ],
  };
  const [
    bookings,
    custody,
    kitCustody,
    otherBookings,
    labTasks,
    cardAccess,
    operations,
    auth,
  ] = await Promise.all([
    tx.booking.count({
      where: {
        AND: [
          associatedBookings,
          {
            OR: [
              { status: { in: ["DRAFT", "RESERVED", "ONGOING", "OVERDUE"] } },
              {
                bookingAssets: {
                  some: { checkedOutAt: { not: null }, checkedInAt: null },
                },
              },
            ],
          },
        ],
      },
    }),
    tx.custody.count({ where: { teamMemberId: { in: memberIds } } }),
    tx.kitCustody.count({ where: { custodianId: { in: memberIds } } }),
    tx.booking.count({
      where: {
        AND: [associatedBookings, { organizationId: { not: organizationId } }],
      },
    }),
    tx.labTask.count({
      where: { assignedToUserId: user.id, completedAt: null, deletedAt: null },
    }),
    tx.cardAccessRequest.count({
      where: { applicantId: user.id, cancelledAt: null },
    }),
    tx.ioioWriteOperation.count({
      where: {
        userId: user.id,
        OR: [
          { organizationId: { not: organizationId } },
          {
            status: {
              in: [
                "PENDING_APPROVAL",
                "PENDING_PREPARATION",
                "ASSIGNING",
                "ASSIGNED",
                "READY_FOR_PICKUP",
                "RETURN_PENDING",
                "PENDING",
                "PROCESSING",
              ],
            },
          },
        ],
      },
    }),
    tx.$queryRaw<
      {
        last_sign_in_at: Date | null;
        email: string | null;
        external: boolean;
      }[]
    >`
      SELECT u.last_sign_in_at, u.email,
        EXISTS (SELECT 1 FROM auth.identities i WHERE i.user_id = u.id AND i.provider <> 'email')
          OR EXISTS (SELECT 1 FROM storage.objects o WHERE COALESCE(to_jsonb(o)->>'owner_id', to_jsonb(o)->>'owner') = u.id::text) AS external
      FROM auth.users u WHERE u.id::text = ${user.id}
    `,
  ]);
  if (otherBookings) reasons.push("Booking history in another workspace");
  if (labTasks || cardAccess || operations)
    reasons.push("Unresolved lab task or card access record");
  if (bookings || custody || kitCustody)
    reasons.push("Open booking, loan or custody");
  if (
    auth[0]?.email?.toLowerCase() !== user.email.toLowerCase() ||
    auth[0]?.external
  )
    reasons.push("Auth identity requires review");
  const dates = inactivityDates({
    createdAt: user.createdAt,
    observedFrom,
    activity: [
      user.ioioLastWebActiveAt,
      user.ioioLastCompanionActiveAt,
      auth[0]?.last_sign_in_at ?? null,
    ],
  });
  const cycle = await tx.ioioInactivityCycle.findUnique({
    where: { userId_baseline: { userId: user.id, baseline: dates.baseline } },
  });
  return {
    ...inactivityDates({
      createdAt: user.createdAt,
      observedFrom,
      activity: [dates.baseline],
      warningSentAt: cycle?.warnedAt,
    }),
    reasons,
    cycle,
  };
}

export async function listInactivity(organizationId: string, after?: string) {
  const observedFrom = observationStart();
  const candidates = await db.user.findMany({
    where: {
      deletedAt: null,
      userOrganizations: {
        some: { organizationId, roles: { has: "SELF_SERVICE" } },
      },
      ...(after && { id: { gt: after } }),
    },
    orderBy: { id: "asc" },
    take: 100,
    select: selection,
  });
  const results = [];
  for (const user of candidates) {
    const { reasons, warnAt, removeAt, cycle } = await assess(
      db,
      user,
      organizationId,
      observedFrom
    );
    results.push({
      userId: user.id,
      warnAt,
      removeAt,
      reasons,
      warning: cycle?.warningState ?? "not sent",
      decision: reasons.length
        ? "excluded"
        : warnAt > new Date()
        ? "observing"
        : !cycle || cycle.warningState === "retry"
        ? "warning due"
        : cycle.warningState !== "sent"
        ? "warning needs review"
        : removeAt > new Date()
        ? "warning period"
        : "removal eligible",
    });
  }
  return {
    results,
    next: candidates.length === 100 ? candidates.at(-1)?.id : undefined,
  };
}

export async function runInactivity(organizationId: string, apply: boolean) {
  const observedFrom = observationStart();
  const target = await db.organization.findUnique({
    where: { id: organizationId },
    select: { type: true },
  });
  if (target?.type !== "TEAM")
    throw new Error("Configure an IOIO Team workspace ID.");
  if (
    apply &&
    (process.env.IOIO_INACTIVITY_ENABLED !== "true" ||
      process.env.IOIO_INACTIVITY_ORGANIZATION_ID !== organizationId)
  )
    throw new Error("Inactivity removal is disabled.");
  const now = new Date();
  const report = [];
  let after: string | undefined;
  do {
    const page = await listInactivity(organizationId, after);
    for (const item of page.results) {
      report.push(item);
      if (!apply || item.reasons.length || item.warnAt > now) continue;
      const claim = await db.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT 1 FROM "User" WHERE id = ${item.userId} FOR UPDATE`;
          await tx.$queryRaw`SELECT 1 FROM auth.users WHERE id::text = ${item.userId} FOR UPDATE`;
          const user = await tx.user.findUnique({
            where: { id: item.userId },
            select: selection,
          });
          if (!user) return;
          const { baseline, warnAt, removeAt, reasons, cycle } = await assess(
            tx,
            user,
            organizationId,
            observedFrom
          );
          if (reasons.length || warnAt > now) return;
          const where = { userId_baseline: { userId: user.id, baseline } };
          if (!cycle || cycle.warningState === "retry") {
            const earliest = new Date(
              Math.max(removeAt.getTime(), addCalendarMonths(now, 1).getTime())
            );
            await tx.ioioInactivityCycle.upsert({
              where,
              create: {
                userId: user.id,
                organizationId,
                baseline,
                warningState: "submitting",
              },
              update: { warningState: "submitting" },
            });
            return { where, to: user.email, earliest };
          }
          if (
            cycle.warningState !== "sent" ||
            removeAt > now ||
            cycle.removalState
          )
            return;

          await tx.$executeRaw`DELETE FROM auth.sessions WHERE user_id::text = ${user.id}`;

          // Preserve the User and TeamMember keys used by history. Hard-deleting either
          // would cascade to Booking and equipment models.
          await tx.teamMember.updateMany({
            where: { userId: user.id, organizationId },
            data: { userId: null, name: "Former student", deletedAt: now },
          });
          await tx.userOrganization.deleteMany({
            where: { userId: user.id, organizationId },
          });
          await tx.userContact.deleteMany({ where: { userId: user.id } });
          await tx.userBusinessIntel.deleteMany({ where: { userId: user.id } });
          await tx.userEmailPreference.deleteMany({
            where: { userId: user.id },
          });
          await tx.ioioStaffMailSubmission.deleteMany({
            where: { organizationId, recipientId: user.id },
          });
          await tx.user.update({
            where: { id: user.id },
            data: {
              email: `deleted+${randomUUID()}@deleted.shelf.nu`,
              username: `deleted+${randomUUID()}`,
              firstName: null,
              lastName: null,
              displayName: "Former student",
              deletedAt: now,
              lastSelectedOrganizationId: null,
              lastMobileActiveAt: null,
              ioioLastWebActiveAt: null,
              ioioLastCompanionActiveAt: null,
            },
          });
          await tx.ioioInactivityCycle.update({
            where,
            data: { removalState: "auth-pending" },
          });
        },
        { isolationLevel: "Serializable" }
      );
      if (claim) {
        let state = "sent";
        try {
          await triggerEmail({
            to: claim.to,
            ...renderInactivityWarning(claim.earliest, SERVER_URL),
          });
        } catch (cause) {
          const code =
            cause instanceof ShelfError
              ? cause.additionalData?.smtpResponseCode
              : undefined;
          state =
            typeof code === "number" && code >= 400 && code < 500
              ? "retry"
              : "unconfirmed";
        }
        await db.ioioInactivityCycle.update({
          where: claim.where,
          data: {
            warningState: state,
            warnedAt: state === "sent" ? now : null,
          },
        });
      }
    }
    after = page.next;
  } while (after);

  const pending = await db.ioioInactivityCycle.findMany({
    where: { organizationId, removalState: "auth-pending" },
  });
  if (apply)
    for (const cycle of pending) {
      const user = await db.user.findUnique({
        where: { id: cycle.userId },
        select: selection,
      });
      if (
        !user?.deletedAt ||
        !user.email.endsWith("@deleted.shelf.nu") ||
        user.userOrganizations.length ||
        user.organizations.length ||
        user.teamMembers.length
      )
        continue;
      const { error } = await getSupabaseAdmin().auth.admin.deleteUser(
        cycle.userId,
        false
      );
      if (!error || error.code === "user_not_found")
        await db.ioioInactivityCycle.update({
          where: {
            userId_baseline: { userId: cycle.userId, baseline: cycle.baseline },
          },
          data: { removalState: "complete", removedAt: new Date() },
        });
    }
  return {
    mode: apply ? "enabled" : "dry-run",
    asOf: now,
    report,
    authCleanupPending: pending.length,
  };
}
