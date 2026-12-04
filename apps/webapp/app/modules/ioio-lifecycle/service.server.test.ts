// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  findMany: vi.fn(),
  findUnique: vi.fn(),
  bookingCount: vi.fn(),
  count: vi.fn(),
  cycle: vi.fn(),
  upsert: vi.fn(),
  pending: vi.fn(),
  mark: vi.fn(),
  query: vi.fn(),
  execute: vi.fn(),
  revokeMembership: vi.fn(),
  detachMember: vi.fn(),
  anonymize: vi.fn(),
  removeAuth: vi.fn(),
  smtp: vi.fn(),
}));
// why: exercise service orchestration and failure recovery without production data or a local database.
vi.mock("~/database/db.server", () => ({
  db: (() => {
    const connection = {
      $queryRaw: mock.query,
      $executeRaw: mock.execute,
      organization: {
        findUnique: () => Promise.resolve({ type: "TEAM" }),
      },
      user: {
        findMany: mock.findMany,
        findUnique: mock.findUnique,
        update: mock.anonymize,
      },
      booking: { count: mock.bookingCount },
      custody: { count: mock.count },
      kitCustody: { count: mock.count },
      labTask: { count: mock.count },
      cardAccessRequest: { count: mock.count },
      ioioWriteOperation: { count: mock.count },
      ioioInactivityCycle: {
        findUnique: mock.cycle,
        findMany: mock.pending,
        update: mock.mark,
        upsert: mock.upsert,
      },
      teamMember: { updateMany: mock.detachMember },
      userOrganization: { deleteMany: mock.revokeMembership },
      userContact: { deleteMany: vi.fn() },
      userBusinessIntel: { deleteMany: vi.fn() },
      userEmailPreference: { deleteMany: vi.fn() },
      ioioStaffMailSubmission: { deleteMany: vi.fn() },
    };
    return {
      ...connection,
      $transaction: (run: (connection: Record<string, unknown>) => unknown) =>
        Promise.resolve(run(connection)),
    };
  })(),
}));
// why: exercise the durable Auth handoff without removing any real authentication identity.
vi.mock("~/integrations/supabase/client", () => ({
  getSupabaseAdmin: () => ({
    auth: { admin: { deleteUser: mock.removeAuth } },
  }),
}));
// why: SMTP submission is an external side effect.
vi.mock("~/emails/email.worker.server", () => ({ triggerEmail: mock.smtp }));
import { listInactivity, runInactivity } from "./service.server";

const candidate = {
  id: "student",
  email: "student@example.org",
  createdAt: new Date("2025-01-01"),
  deletedAt: null,
  roles: [{ name: "USER" }],
  organizations: [],
  userOrganizations: [{ organizationId: "lab", roles: ["SELF_SERVICE"] }],
  teamMembers: [{ id: "member", organizationId: "lab" }],
  ioioLabTAAssignments: [],
  ioioLastWebActiveAt: null,
  ioioLastCompanionActiveAt: null,
};
const baseline = new Date("2025-02-01");
const pending = { userId: "student", baseline, removalState: "auth-pending" };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-02-04T12:00:00Z"));
  vi.resetAllMocks();
  vi.stubEnv("IOIO_INACTIVITY_OBSERVED_FROM", "2025-02-01");
  vi.stubEnv("IOIO_INACTIVITY_ORGANIZATION_ID", "lab");
  vi.stubEnv("IOIO_INACTIVITY_ENABLED", "true");
  mock.findMany.mockResolvedValue([candidate]);
  mock.findUnique.mockResolvedValue(candidate);
  mock.query.mockResolvedValue([
    { email: candidate.email, last_sign_in_at: null, external: false },
  ]);
  mock.bookingCount.mockResolvedValue(0);
  mock.count.mockResolvedValue(0);
  mock.cycle.mockResolvedValue(null);
  mock.pending.mockResolvedValue([]);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it("reports exclusions for a privileged member with a loan and another workspace", async () => {
  mock.findMany.mockResolvedValue([
    {
      ...candidate,
      roles: [{ name: "ADMIN" }],
      organizations: [{ id: "other" }],
    },
  ]);
  mock.bookingCount.mockResolvedValue(1);
  const { results } = await listInactivity("lab");
  expect(results[0]).toMatchObject({
    decision: "excluded",
    reasons: expect.arrayContaining([
      "Protected or privileged account",
      "Other workspace membership, ownership, or dependency",
      "Open booking, loan or custody",
    ]),
  });
  expect(mock.removeAuth).not.toHaveBeenCalled();
});

it("never writes in dry-run mode even when an account is eligible", async () => {
  mock.cycle.mockResolvedValue({
    warningState: "sent",
    warnedAt: new Date("2026-01-01"),
  });
  expect((await runInactivity("lab", false)).report[0]?.decision).toBe(
    "removal eligible"
  );
  expect(mock.anonymize).not.toHaveBeenCalled();
  expect(mock.smtp).not.toHaveBeenCalled();
  expect(mock.removeAuth).not.toHaveBeenCalled();
});

it("sends one warning and schedules removal at least one calendar month later", async () => {
  mock.upsert.mockResolvedValue({});
  await runInactivity("lab", true);
  expect(mock.smtp).toHaveBeenCalledTimes(1);
  expect(mock.smtp).toHaveBeenCalledWith(
    expect.objectContaining({ to: candidate.email })
  );
  expect(mock.upsert).toHaveBeenCalledWith(
    expect.objectContaining({
      create: expect.objectContaining({ warningState: "submitting" }),
    })
  );
  expect(mock.mark).toHaveBeenCalledWith(
    expect.objectContaining({
      data: { warningState: "sent", warnedAt: expect.any(Date) },
    })
  );
  expect(mock.removeAuth).not.toHaveBeenCalled();
  expect(mock.anonymize).not.toHaveBeenCalled();
});

it("leaves a durable Auth cleanup after failure and finishes when the identity is absent", async () => {
  mock.pending.mockResolvedValue([pending]);
  mock.findMany.mockResolvedValue([]);
  mock.findUnique.mockResolvedValue({
    ...candidate,
    email: "deleted+random@deleted.shelf.nu",
    deletedAt: new Date(),
    userOrganizations: [],
    teamMembers: [],
  });
  mock.removeAuth
    .mockResolvedValueOnce({ error: { code: "unexpected_failure" } })
    .mockResolvedValueOnce({ error: { code: "user_not_found" } });
  await runInactivity("lab", true);
  expect(mock.mark).not.toHaveBeenCalled();
  await runInactivity("lab", true);
  expect(mock.removeAuth).toHaveBeenLastCalledWith("student", false);
  expect(mock.mark).toHaveBeenCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({ removalState: "complete" }),
    })
  );
});
