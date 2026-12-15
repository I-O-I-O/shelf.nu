import { beforeEach, describe, expect, it, vi } from "vitest";

const database = vi.hoisted(() => ({
  queryRaw: vi.fn(),
  itemFindFirst: vi.fn(),
  itemUpdateMany: vi.fn(),
  operationUpdateMany: vi.fn(),
}));

// why: the test verifies stale lease reclamation without a live database or an actual worker process restart.
vi.mock("~/database/db.server", () => ({
  db: {
    $transaction: (callback: (tx: unknown) => Promise<unknown>) =>
      callback({
        $queryRaw: database.queryRaw,
        ioioImportItem: {
          findFirst: database.itemFindFirst,
          updateMany: database.itemUpdateMany,
        },
        ioioWriteOperation: { updateMany: database.operationUpdateMany },
      }),
  },
}));
// why: claiming a job is independent of its private document storage.
vi.mock("~/integrations/supabase/client", () => ({
  getSupabaseAdmin: vi.fn(),
}));
// why: lease recovery should not emit real app logs during a unit test.
vi.mock("~/utils/logger", () => ({
  Logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
// why: this test exercises claim/recovery only and must not run PDF extraction or Claude.
vi.mock("./inventory-import.server", () => ({
  prepareStaffInventoryImport: vi.fn(),
}));

import { IMPORT_ANALYSIS_LEASE_MS } from "./inventory-import-jobs.server";
import { claimInventoryImportJob } from "./inventory-import-worker.server";

describe("persistent inventory import worker lease recovery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    database.queryRaw.mockResolvedValue([{ locked: true }]);
    database.itemFindFirst.mockImplementation((query: unknown) => {
      if (
        query &&
        typeof query === "object" &&
        "where" in query &&
        query.where &&
        typeof query.where === "object" &&
        "heartbeatAt" in query.where
      )
        return Promise.resolve(null);
      return Promise.resolve({
        id: "item-1",
        operationId: "job-1",
        organizationId: "org-1",
        status: "ANALYZING",
        heartbeatAt: new Date(Date.now() - 1_000),
        attempt: 1,
        writtenState: {
          objectPath: "imports/job-1.pdf",
          filename: "parts.pdf",
        },
        operation: { userId: "staff-1" },
      });
    });
    database.itemUpdateMany.mockResolvedValue({ count: 1 });
    database.operationUpdateMany.mockResolvedValue({ count: 1 });
  });

  it("reclaims an expired analysis lease after a worker restart", async () => {
    const claimed = await claimInventoryImportJob();
    expect(claimed).toMatchObject({
      operationId: "job-1",
      organizationId: "org-1",
      attempt: 2,
      writtenState: { objectPath: "imports/job-1.pdf" },
    });
    expect(claimed?.heartbeatAt.getTime()).toBeGreaterThan(
      Date.now() + IMPORT_ANALYSIS_LEASE_MS - 2_000
    );
    expect(database.itemUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "EXTRACTING",
          attempt: { increment: 1 },
        }),
      })
    );
  });
});
