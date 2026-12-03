import { beforeEach, describe, expect, it, vi } from "vitest";

const dbMock = vi.hoisted(() => ({
  organization: { findUnique: vi.fn(), update: vi.fn() },
  emailTemplate: { findUnique: vi.fn().mockResolvedValue(null) },
  annualAccessApproval: {
    findMany: vi.fn(),
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    create: vi.fn(),
    updateMany: vi.fn(),
  },
  annualAccessApprovalNotification: {
    findFirst: vi.fn(),
    findMany: vi.fn(),
    updateMany: vi.fn(),
    upsert: vi.fn(),
    create: vi.fn(),
  },
  ioioLabTA: { findFirst: vi.fn() },
  userOrganization: {
    findFirst: vi.fn(),
    findMany: vi.fn(),
    findUnique: vi.fn(),
    upsert: vi.fn(),
  },
  user: { findUnique: vi.fn(), updateMany: vi.fn() },
  teamMember: { findFirst: vi.fn(), create: vi.fn() },
  $queryRaw: vi.fn(),
  $transaction: vi.fn(),
}));

// why: exercising the approval decision lifecycle without a live database.
vi.mock("~/database/db.server", () => ({ db: dbMock }));
// why: approval tests do not send real mail.
vi.mock("~/emails/mail.server", () => ({ sendEmail: vi.fn() }));
// why: email preferences live outside the approval lifecycle.
vi.mock("~/modules/email-preferences/service.server", () => ({
  shouldSendOptionalEmail: vi.fn().mockResolvedValue(false),
}));

import { sendEmail } from "~/emails/mail.server";
import { shouldSendOptionalEmail } from "~/modules/email-preferences/service.server";
import {
  ACCESS_APPROVAL_RENEWAL_MODE,
  assertAnnualAccessApproved,
  getApprovalValidUntil,
  getCurrentApprovalCycle,
  getStaffAnnualAccessApprovals,
  grantAnnualAccessToStudent,
  getStudentAnnualAccessApproval,
  markAnnualAccessApprovalNotificationRead,
  reapproveAnnualAccessApproval,
  requestStudentAnnualAccessApproval,
  reviewAnnualAccessApprovals,
  revokeAnnualAccessApproval,
  type AccessApprovalSettings,
} from "./annual-access.server";

const baseSettings: AccessApprovalSettings = {
  required: true,
  renewalMode: ACCESS_APPROVAL_RENEWAL_MODE.ACADEMIC_YEAR,
  renewalMonth: 9,
  customMonths: null,
  studentMessage: "Approval required",
};

describe("configurable Student access approval periods", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    dbMock.annualAccessApprovalNotification.create.mockResolvedValue({});
    dbMock.annualAccessApprovalNotification.upsert.mockResolvedValue({});
    dbMock.annualAccessApprovalNotification.updateMany.mockResolvedValue({
      count: 1,
    });
    dbMock.userOrganization.findMany.mockResolvedValue([]);
    dbMock.$transaction.mockImplementation((callback) =>
      typeof callback === "function"
        ? callback({
            $queryRaw: dbMock.$queryRaw,
            annualAccessApproval: dbMock.annualAccessApproval,
            annualAccessApprovalNotification:
              dbMock.annualAccessApprovalNotification,
          })
        : Promise.all(callback)
    );
  });

  it("uses the configured renewal month to resolve academic cycles", () => {
    const cycle = getCurrentApprovalCycle(
      new Date("2026-07-20T12:00:00.000Z"),
      { ...baseSettings, renewalMonth: 8 }
    );

    expect(cycle.approvalYear).toBe(2025);
    expect(cycle.label).toBe("2025-2026");
    expect(cycle.start.toISOString()).toBe("2025-08-01T00:00:00.000Z");
  });

  it("stores a configured academic renewal expiry without using a fixed September", () => {
    const validUntil = getApprovalValidUntil(
      new Date("2026-07-20T12:00:00.000Z"),
      { ...baseSettings, renewalMonth: 8 }
    );

    expect(validUntil.toISOString()).toBe("2026-07-31T23:59:59.999Z");
  });

  it.each([
    [
      ACCESS_APPROVAL_RENEWAL_MODE.TWELVE_MONTHS,
      null,
      "2027-10-15T23:59:59.999Z",
    ],
    [ACCESS_APPROVAL_RENEWAL_MODE.SIX_MONTHS, null, "2027-04-15T23:59:59.999Z"],
    [ACCESS_APPROVAL_RENEWAL_MODE.CUSTOM, 9, "2027-07-15T23:59:59.999Z"],
  ] as const)(
    "calculates %s validity from the approval date",
    (renewalMode, customMonths, expected) => {
      expect(
        getApprovalValidUntil(new Date("2026-10-15T12:30:00.000Z"), {
          ...baseSettings,
          renewalMode,
          customMonths,
        }).toISOString()
      ).toBe(expected);
    }
  );

  it("notifies opted-in Staff once per email after creating a new request", async () => {
    dbMock.organization.findUnique.mockResolvedValue({
      name: "IOIO Lab",
      accessApprovalRequired: true,
      accessApprovalRenewalMode: ACCESS_APPROVAL_RENEWAL_MODE.ACADEMIC_YEAR,
      accessApprovalRenewalMonth: 9,
      accessApprovalCustomMonths: null,
      accessApprovalStudentMessage: null,
    });
    dbMock.annualAccessApproval.findFirst.mockResolvedValue(null);
    dbMock.annualAccessApproval.findMany.mockResolvedValue([]);
    dbMock.annualAccessApproval.create.mockResolvedValue({ id: "approval-1" });
    dbMock.user.findUnique.mockResolvedValue({
      id: "student-1",
      email: "student@example.test",
      firstName: "Alex",
      lastName: "Student",
      displayName: null,
      profilePicture: null,
      sso: null,
    });
    dbMock.userOrganization.findMany.mockResolvedValue([
      {
        user: {
          id: "staff-1",
          email: "staff@example.test",
          firstName: "Lab",
          lastName: "Staff",
          displayName: null,
          deletedAt: null,
        },
      },
      {
        user: {
          id: "staff-duplicate-address",
          email: "STAFF@example.test",
          firstName: "Other",
          lastName: "Staff",
          displayName: null,
          deletedAt: null,
        },
      },
      {
        user: {
          id: "staff-opted-out",
          email: "quiet@example.test",
          firstName: "Quiet",
          lastName: "Staff",
          displayName: null,
          deletedAt: null,
        },
      },
    ]);
    vi.mocked(shouldSendOptionalEmail).mockImplementation((userId) =>
      Promise.resolve(userId !== "staff-opted-out")
    );

    const request = {
      organizationId: "org-1",
      userId: "student-1",
    };
    await expect(
      requestStudentAnnualAccessApproval(request)
    ).resolves.toMatchObject({
      status: "PENDING",
    });

    expect(dbMock.userOrganization.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: "org-1",
          roles: { hasSome: ["ADMIN", "OWNER"] },
        }),
      })
    );
    expect(sendEmail).toHaveBeenCalledTimes(2);
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "staff@example.test",
        subject: expect.stringContaining("Annual laboratory access request"),
        text: expect.stringContaining("student@example.test"),
        html: expect.stringContaining("/settings/access-approval"),
      })
    );
    expect(shouldSendOptionalEmail).toHaveBeenCalledWith(
      "staff-opted-out",
      "ANNUAL_ACCESS_UPDATE"
    );
    expect(sendEmail).not.toHaveBeenCalledWith(
      expect.objectContaining({ to: "quiet@example.test" })
    );

    dbMock.annualAccessApproval.findFirst.mockResolvedValueOnce({
      id: "approval-1",
    });
    await expect(
      requestStudentAnnualAccessApproval(request)
    ).rejects.toMatchObject({
      status: 409,
    });
    expect(sendEmail).toHaveBeenCalledTimes(2);
  });

  it("respects a disabled Staff access-request template", async () => {
    dbMock.organization.findUnique.mockResolvedValue({
      name: "IOIO Lab",
      accessApprovalRequired: true,
      accessApprovalRenewalMode: ACCESS_APPROVAL_RENEWAL_MODE.ACADEMIC_YEAR,
      accessApprovalRenewalMonth: 9,
      accessApprovalCustomMonths: null,
      accessApprovalStudentMessage: null,
    });
    dbMock.annualAccessApproval.findFirst.mockResolvedValue(null);
    dbMock.annualAccessApproval.findMany.mockResolvedValue([]);
    dbMock.annualAccessApproval.create.mockResolvedValue({ id: "approval-1" });
    dbMock.user.findUnique.mockResolvedValue({
      id: "student-1",
      email: "student@example.test",
      firstName: "Alex",
      lastName: "Student",
      displayName: null,
      profilePicture: null,
      sso: null,
    });
    dbMock.userOrganization.findMany.mockResolvedValue([
      {
        user: {
          id: "staff-1",
          email: "staff@example.test",
          firstName: "Lab",
          lastName: "Staff",
          displayName: null,
          deletedAt: null,
        },
      },
    ]);
    dbMock.emailTemplate.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ enabled: false } as never);
    vi.mocked(shouldSendOptionalEmail).mockResolvedValue(true);

    await requestStudentAnnualAccessApproval({
      organizationId: "org-1",
      userId: "student-1",
    });

    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: "student@example.test" })
    );
  });

  it("does not require approval for ADMIN or IOIO TAs", async () => {
    await expect(
      assertAnnualAccessApproved({
        organizationId: "org-1",
        userId: "staff-1",
        role: "ADMIN",
      })
    ).resolves.toBeUndefined();
    expect(dbMock.ioioLabTA.findFirst).not.toHaveBeenCalled();

    dbMock.ioioLabTA.findFirst.mockResolvedValue({ id: "ta-1" });
    await expect(
      assertAnnualAccessApproved({
        organizationId: "org-1",
        userId: "ta-1",
        role: "SELF_SERVICE",
      })
    ).resolves.toBeUndefined();
    expect(dbMock.organization.findUnique).not.toHaveBeenCalled();
  });

  it("allows Student borrowing when the organization disables the requirement", async () => {
    dbMock.ioioLabTA.findFirst.mockResolvedValue(null);
    dbMock.organization.findUnique.mockResolvedValue({
      accessApprovalRequired: false,
      accessApprovalRenewalMode: ACCESS_APPROVAL_RENEWAL_MODE.ACADEMIC_YEAR,
      accessApprovalRenewalMonth: 9,
      accessApprovalCustomMonths: null,
      accessApprovalStudentMessage: null,
    });

    await expect(
      assertAnnualAccessApproved({
        organizationId: "org-1",
        userId: "student-1",
        role: "SELF_SERVICE",
      })
    ).resolves.toBeUndefined();
    expect(dbMock.annualAccessApproval.findMany).not.toHaveBeenCalled();
  });

  it("blocks Student borrowing while the current approval is pending", async () => {
    dbMock.ioioLabTA.findFirst.mockResolvedValue(null);
    dbMock.organization.findUnique.mockResolvedValue({
      accessApprovalRequired: true,
      accessApprovalRenewalMode: ACCESS_APPROVAL_RENEWAL_MODE.ACADEMIC_YEAR,
      accessApprovalRenewalMonth: 9,
      accessApprovalCustomMonths: null,
      accessApprovalStudentMessage: null,
    });
    dbMock.annualAccessApproval.findMany.mockResolvedValue([
      {
        id: "approval-pending",
        status: "PENDING",
        approvalYear: 2026,
        requestedAt: new Date("2026-10-01T00:00:00.000Z"),
        approvedAt: null,
        validUntil: null,
        reviewedAt: null,
        staffComment: null,
      },
    ]);

    await expect(
      assertAnnualAccessApproved({
        organizationId: "org-1",
        userId: "student-1",
        role: "SELF_SERVICE",
        now: new Date("2026-10-19T12:00:00.000Z"),
      })
    ).rejects.toMatchObject({ status: 403 });
    expect(dbMock.annualAccessApproval.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { organizationId: "org-1", userId: "student-1" },
      })
    );
  });

  it("rejects new Student borrowing when required approval has expired", async () => {
    dbMock.ioioLabTA.findFirst.mockResolvedValue(null);
    dbMock.organization.findUnique.mockResolvedValue({
      accessApprovalRequired: true,
      accessApprovalRenewalMode: ACCESS_APPROVAL_RENEWAL_MODE.ACADEMIC_YEAR,
      accessApprovalRenewalMonth: 9,
      accessApprovalCustomMonths: null,
      accessApprovalStudentMessage: null,
    });
    dbMock.annualAccessApproval.findMany.mockResolvedValue([]);

    await expect(
      assertAnnualAccessApproved({
        organizationId: "org-1",
        userId: "student-1",
        role: "SELF_SERVICE",
        now: new Date("2026-09-22T12:00:00.000Z"),
      })
    ).rejects.toMatchObject({ status: 403 });
  });

  it("treats a revoked approval as inactive for Student borrowing", async () => {
    dbMock.ioioLabTA.findFirst.mockResolvedValue(null);
    dbMock.organization.findUnique.mockResolvedValue({
      accessApprovalRequired: true,
      accessApprovalRenewalMode: ACCESS_APPROVAL_RENEWAL_MODE.ACADEMIC_YEAR,
      accessApprovalRenewalMonth: 9,
      accessApprovalCustomMonths: null,
      accessApprovalStudentMessage: null,
    });
    dbMock.annualAccessApproval.findMany.mockResolvedValue([
      {
        id: "approval-1",
        status: "REVOKED",
        approvalYear: 2026,
        requestedAt: new Date("2026-09-01T00:00:00Z"),
        approvedAt: new Date("2026-09-02T00:00:00Z"),
        validUntil: new Date("2027-08-31T23:59:59.999Z"),
        reviewedAt: new Date("2026-09-20T00:00:00Z"),
        staffComment: null,
      },
    ]);

    await expect(
      getStudentAnnualAccessApproval({
        organizationId: "org-1",
        userId: "student-1",
        now: new Date("2026-09-22T12:00:00.000Z"),
      })
    ).resolves.toMatchObject({ status: "REVOKED" });
    await expect(
      assertAnnualAccessApproved({
        organizationId: "org-1",
        userId: "student-1",
        role: "SELF_SERVICE",
        now: new Date("2026-09-22T12:00:00.000Z"),
      })
    ).rejects.toMatchObject({ status: 403 });
  });

  it("lets a later revocation override an older still-valid approval", async () => {
    dbMock.ioioLabTA.findFirst.mockResolvedValue(null);
    dbMock.organization.findUnique.mockResolvedValue({
      accessApprovalRequired: true,
      accessApprovalRenewalMode: ACCESS_APPROVAL_RENEWAL_MODE.ACADEMIC_YEAR,
      accessApprovalRenewalMonth: 9,
      accessApprovalCustomMonths: null,
      accessApprovalStudentMessage: null,
    });
    dbMock.annualAccessApproval.findMany.mockResolvedValue([
      {
        id: "approval-old",
        status: "APPROVED",
        approvalYear: 2026,
        requestedAt: new Date("2026-09-01T00:00:00Z"),
        approvedAt: new Date("2026-09-02T00:00:00Z"),
        validUntil: new Date("2027-08-31T23:59:59.999Z"),
        reviewedAt: new Date("2026-09-02T00:00:00Z"),
        staffComment: null,
      },
      {
        id: "approval-revoked",
        status: "REVOKED",
        approvalYear: 2026,
        requestedAt: new Date("2026-09-01T00:00:00Z"),
        approvedAt: new Date("2026-09-02T00:00:00Z"),
        validUntil: new Date("2027-08-31T23:59:59.999Z"),
        reviewedAt: new Date("2026-09-20T00:00:00Z"),
        staffComment: null,
      },
    ]);

    await expect(
      getStudentAnnualAccessApproval({
        organizationId: "org-1",
        userId: "student-1",
        now: new Date("2026-09-22T12:00:00Z"),
      })
    ).resolves.toMatchObject({ status: "REVOKED" });
    await expect(
      assertAnnualAccessApproved({
        organizationId: "org-1",
        userId: "student-1",
        role: "SELF_SERVICE",
        now: new Date("2026-09-22T12:00:00Z"),
      })
    ).rejects.toMatchObject({ status: 403 });
  });

  it("lets a later grant restore access after revocation", async () => {
    dbMock.organization.findUnique.mockResolvedValue({
      accessApprovalRequired: true,
      accessApprovalRenewalMode: ACCESS_APPROVAL_RENEWAL_MODE.ACADEMIC_YEAR,
      accessApprovalRenewalMonth: 9,
      accessApprovalCustomMonths: null,
      accessApprovalStudentMessage: null,
    });
    dbMock.annualAccessApproval.findMany.mockResolvedValue([
      {
        id: "approval-revoked",
        status: "REVOKED",
        approvalYear: 2026,
        requestedAt: new Date("2026-09-01T00:00:00Z"),
        approvedAt: new Date("2026-09-02T00:00:00Z"),
        validUntil: new Date("2027-08-31T23:59:59.999Z"),
        reviewedAt: new Date("2026-09-20T00:00:00Z"),
        staffComment: null,
      },
      {
        id: "approval-granted-later",
        status: "APPROVED",
        approvalYear: 2026,
        requestedAt: new Date("2026-09-01T00:00:00Z"),
        approvedAt: new Date("2026-09-21T00:00:00Z"),
        validUntil: new Date("2027-08-31T23:59:59.999Z"),
        reviewedAt: new Date("2026-09-21T00:00:00Z"),
        staffComment: null,
      },
    ]);

    await expect(
      getStudentAnnualAccessApproval({
        organizationId: "org-1",
        userId: "student-1",
        now: new Date("2026-09-22T12:00:00Z"),
      })
    ).resolves.toMatchObject({
      status: "APPROVED",
      approvalId: "approval-granted-later",
    });
  });

  it("revokes borrowing in the same session, accepts a new request and restores the same Student", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-22T12:00:00Z"));
    try {
      const account = { organizationId: "org-1", userId: "student-1" };
      const staffUserId = "staff-1";
      const membership = {
        user: { id: account.userId, email: "student@example.test" },
      };
      dbMock.user.findUnique.mockResolvedValue(membership.user);
      vi.mocked(shouldSendOptionalEmail).mockResolvedValue(true);
      type Decision = {
        id: string;
        status: string;
        approvalYear: number;
        requestedAt: Date;
        reviewedAt: Date | null;
        approvedAt: Date | null;
        validUntil: Date | null;
      };
      const decisions: Decision[] = [];
      dbMock.userOrganization.findFirst.mockResolvedValue(membership);
      dbMock.ioioLabTA.findFirst.mockResolvedValue(null);
      dbMock.organization.findUnique.mockResolvedValue({
        accessApprovalRequired: true,
      });
      dbMock.annualAccessApproval.findMany.mockImplementation(() => [
        ...decisions,
      ]);
      dbMock.annualAccessApproval.findFirst.mockImplementation(({ where }) => {
        if (where.id)
          return (
            decisions.find((row) => row.id === where.id) && {
              ...account,
              student: membership.user,
            }
          );
        return decisions.find((row) => row.status === where.status) ?? null;
      });
      dbMock.annualAccessApproval.create.mockImplementation(({ data }) => {
        const row = {
          id: `decision-${decisions.length + 1}`,
          requestedAt: new Date(),
          reviewedAt: null,
          approvedAt: null,
          validUntil: null,
          ...data,
        };
        decisions.push(row);
        return row;
      });
      dbMock.annualAccessApproval.updateMany.mockImplementation(
        ({ where, data }) => {
          const row = decisions.find(
            (row) => row.id === where.id && row.status === where.status
          );
          if (!row) return { count: 0 };
          Object.assign(row, data);
          return { count: 1 };
        }
      );

      const canBorrow = () =>
        assertAnnualAccessApproved({ ...account, role: "SELF_SERVICE" });
      await expect(canBorrow()).rejects.toMatchObject({ status: 403 });
      await grantAnnualAccessToStudent({
        organizationId: account.organizationId,
        staffUserId,
        studentUserId: account.userId,
      });
      await expect(canBorrow()).resolves.toBeUndefined();
      vi.advanceTimersByTime(1000);

      await revokeAnnualAccessApproval({
        organizationId: account.organizationId,
        staffUserId,
        requestId: "decision-1",
      });
      await expect(canBorrow()).rejects.toMatchObject({ status: 403 });
      await expect(
        getStudentAnnualAccessApproval(account)
      ).resolves.toMatchObject({ status: "REVOKED" });
      expect(decisions.map((row) => row.status)).toEqual([
        "APPROVED",
        "REVOKED",
      ]);
      expect(dbMock.user.updateMany).not.toHaveBeenCalled();
      expect(dbMock.teamMember.create).not.toHaveBeenCalled();

      vi.advanceTimersByTime(1000);
      await expect(
        requestStudentAnnualAccessApproval(account)
      ).resolves.toMatchObject({ status: "PENDING" });
      await expect(canBorrow()).rejects.toMatchObject({ status: 403 });
      vi.advanceTimersByTime(1000);
      await expect(
        reapproveAnnualAccessApproval({
          organizationId: account.organizationId,
          staffUserId,
          requestId: "decision-2",
        })
      ).resolves.toEqual({ reapproved: true });
      await expect(canBorrow()).resolves.toBeUndefined();
      expect(decisions.map((row) => row.status)).toEqual([
        "APPROVED",
        "REVOKED",
        "APPROVED",
      ]);
      expect(
        dbMock.annualAccessApprovalNotification.create
      ).toHaveBeenCalledTimes(2);
      expect(
        vi.mocked(sendEmail).mock.calls.map(([email]) => email.subject)
      ).toEqual([
        "IOIO Lab borrowing access approved",
        "IOIO Lab borrowing approval revoked",
        "IOIO access approval requested",
        "IOIO Lab borrowing access approved",
      ]);
      expect(sendEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: membership.user.email,
          text: expect.stringContaining("return equipment"),
        })
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("creates an approval notification only for a pending request actually transitioned by Staff", async () => {
    dbMock.organization.findUnique.mockResolvedValue({
      accessApprovalRequired: true,
      accessApprovalRenewalMode: ACCESS_APPROVAL_RENEWAL_MODE.ACADEMIC_YEAR,
      accessApprovalRenewalMonth: 9,
      accessApprovalCustomMonths: null,
      accessApprovalStudentMessage: null,
    });
    dbMock.annualAccessApproval.findMany.mockResolvedValue([
      {
        id: "approval-pending",
        status: "PENDING",
        student: {
          id: "student-1",
          email: "student@example.test",
          firstName: "IOIO",
          lastName: "Student",
          displayName: null,
        },
      },
    ]);
    dbMock.annualAccessApproval.updateMany.mockResolvedValue({ count: 1 });

    await expect(
      reviewAnnualAccessApprovals({
        organizationId: "org-1",
        staffUserId: "staff-1",
        requestIds: ["approval-pending"],
      })
    ).resolves.toMatchObject({ approvedCount: 1, failedCount: 0 });

    expect(dbMock.annualAccessApprovalNotification.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          organizationId: "org-1",
          userId: "student-1",
          approvalId: "approval-pending",
          eventAt: expect.any(Date),
        }),
      })
    );
  });

  it("keeps revoked Students visible in Staff access management", async () => {
    dbMock.organization.findUnique.mockResolvedValue({
      accessApprovalRequired: true,
      accessApprovalRenewalMode: ACCESS_APPROVAL_RENEWAL_MODE.ACADEMIC_YEAR,
      accessApprovalRenewalMonth: 9,
      accessApprovalCustomMonths: null,
      accessApprovalStudentMessage: null,
    });
    dbMock.annualAccessApproval.findMany.mockResolvedValue([
      {
        id: "approval-old",
        status: "APPROVED",
        approvalYear: 2026,
        requestedAt: new Date("2026-09-01T00:00:00Z"),
        approvedAt: new Date("2026-09-02T00:00:00Z"),
        validUntil: new Date("2027-08-31T23:59:59.999Z"),
        reviewedAt: new Date("2026-09-02T00:00:00Z"),
        staffComment: null,
        student: {
          id: "student-1",
          email: "student@example.test",
          firstName: "IOIO",
          lastName: "Student",
          displayName: null,
        },
        reviewedBy: null,
      },
      {
        id: "approval-1",
        status: "REVOKED",
        approvalYear: 2026,
        requestedAt: new Date("2026-09-01T00:00:00Z"),
        approvedAt: new Date("2026-09-02T00:00:00Z"),
        validUntil: new Date("2027-08-31T23:59:59.999Z"),
        reviewedAt: new Date("2026-09-20T00:00:00Z"),
        staffComment: null,
        student: {
          id: "student-1",
          email: "student@example.test",
          firstName: "IOIO",
          lastName: "Student",
          displayName: null,
        },
        reviewedBy: null,
      },
    ]);

    const result = await getStaffAnnualAccessApprovals({
      organizationId: "org-1",
      now: new Date("2026-09-22T12:00:00.000Z"),
    });

    expect(result.access).toHaveLength(1);
    expect(result.access[0]).toMatchObject({
      id: "approval-1",
      accessState: "REVOKED",
    });
  });

  it("grants a Student access from IOIO Users without changing organization membership", async () => {
    dbMock.userOrganization.findFirst.mockResolvedValue({
      user: {
        id: "student-1",
        email: "student@example.test",
        firstName: "IOIO",
        lastName: "Student",
        displayName: null,
      },
    });
    dbMock.ioioLabTA.findFirst.mockResolvedValue(null);
    dbMock.organization.findUnique.mockResolvedValue({
      accessApprovalRequired: true,
      accessApprovalRenewalMode: ACCESS_APPROVAL_RENEWAL_MODE.ACADEMIC_YEAR,
      accessApprovalRenewalMonth: 9,
      accessApprovalCustomMonths: null,
      accessApprovalStudentMessage: null,
    });
    dbMock.annualAccessApproval.findMany.mockResolvedValue([]);
    dbMock.annualAccessApproval.findFirst.mockResolvedValue(null);
    dbMock.annualAccessApproval.create.mockResolvedValue({
      id: "approval-new",
    });

    await expect(
      grantAnnualAccessToStudent({
        organizationId: "org-1",
        staffUserId: "staff-1",
        studentUserId: "student-1",
      })
    ).resolves.toEqual({ granted: true });

    expect(dbMock.userOrganization.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: "org-1",
          userId: "student-1",
          roles: { has: "SELF_SERVICE" },
        }),
      })
    );
    expect(dbMock.annualAccessApproval.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          organizationId: "org-1",
          userId: "student-1",
          status: "APPROVED",
          reviewedByUserId: "staff-1",
        }),
      })
    );
    expect(dbMock.annualAccessApprovalNotification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          organizationId: "org-1",
          userId: "student-1",
          approvalId: "approval-new",
          eventAt: expect.any(Date),
        }),
      })
    );
  });

  it("marks an approval notice read only for its authenticated Student and organization", async () => {
    await markAnnualAccessApprovalNotificationRead({
      organizationId: "org-1",
      userId: "student-1",
      notificationId: "notice-1",
    });

    expect(
      dbMock.annualAccessApprovalNotification.updateMany
    ).toHaveBeenCalledWith({
      where: {
        id: "notice-1",
        organizationId: "org-1",
        userId: "student-1",
        readAt: null,
      },
      data: { readAt: expect.any(Date) },
    });
  });
});
