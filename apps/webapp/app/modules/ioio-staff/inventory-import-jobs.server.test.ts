import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  activeItem: null as { operationId: string } | null,
  transactionTail: Promise.resolve() as Promise<unknown>,
  createOperation: vi.fn(),
  createItem: vi.fn(),
  upload: vi.fn(),
  remove: vi.fn(),
}));

const itemModel = {
  findFirst: vi.fn(() => Promise.resolve(state.activeItem)),
  create: vi.fn(({ data }: { data: { operationId: string } }) => {
    state.activeItem = { operationId: data.operationId };
    return Promise.resolve(data);
  }),
};
const operationModel = {
  findFirst: vi.fn(() => Promise.resolve(null)),
  create: vi.fn((args: unknown) => state.createOperation(args)),
};
const tx = {
  $executeRaw: vi.fn(() => Promise.resolve(1)),
  ioioImportItem: {
    findFirst: itemModel.findFirst,
    create: vi.fn((args: { data: { operationId: string } }) => {
      state.createItem(args);
      return itemModel.create(args);
    }),
  },
  ioioWriteOperation: {
    findFirst: operationModel.findFirst,
    create: operationModel.create,
  },
};

// why: exercise the database enqueue transaction without writing test jobs to a local or production database.
vi.mock("~/database/db.server", () => ({
  db: {
    ioioImportItem: {
      findFirst: () => Promise.resolve({ status: "QUEUED" }),
    },
    $transaction: (callback: (client: typeof tx) => Promise<unknown>) => {
      const task = state.transactionTail.then(() => callback(tx));
      state.transactionTail = task.catch(() => undefined);
      return task;
    },
  },
}));
// why: the test verifies the upload and duplicate cleanup paths, not Supabase storage connectivity.
vi.mock("~/integrations/supabase/client", () => ({
  getSupabaseAdmin: () => ({
    storage: {
      from: () => ({ upload: state.upload, remove: state.remove }),
    },
  }),
}));
// why: staff permission scoping is enforced by the route and service access tests; this test targets deduplication.
vi.mock("./access.server", () => ({
  requireIoioStaffAccess: () =>
    Promise.resolve({
      organizationId: "org-1",
      userId: "staff-1",
    }),
}));
// why: file validation and proposal persistence are tested by the importer suite; enqueue must not invoke inference.
vi.mock("./inventory-import.server", () => ({
  assertStaffInventoryPdfUpload: vi.fn(() => Promise.resolve(undefined)),
  getStaffInventoryImportProposal: vi.fn(),
  STAFF_IMPORT_REVIEW_RETENTION_MS: 24 * 60 * 60 * 1000,
}));

import { enqueueStaffInventoryImport } from "./inventory-import-jobs.server";

describe("persistent PDF import job enqueue", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.activeItem = null;
    state.transactionTail = Promise.resolve();
    state.upload.mockResolvedValue({ error: null });
    state.remove.mockResolvedValue({ error: null });
    state.createOperation.mockResolvedValue({});
    state.createItem.mockResolvedValue({});
  });

  it("deduplicates concurrent uploads of the same PDF within an organization", async () => {
    const file = new File(["%PDF-1.4 inventory"], "inventory.pdf", {
      type: "application/pdf",
    });
    const [first, second] = await Promise.all([
      enqueueStaffInventoryImport({
        context: {} as never,
        request: new Request("http://localhost"),
        file,
      }),
      enqueueStaffInventoryImport({
        context: {} as never,
        request: new Request("http://localhost"),
        file,
      }),
    ]);
    expect(first.operationId).toBe(second.operationId);
    expect(state.createOperation).toHaveBeenCalledOnce();
    expect(state.createItem).toHaveBeenCalledOnce();
    expect(state.remove).toHaveBeenCalledOnce();
  });
});
