import { beforeEach, describe, expect, it, vi } from "vitest";
import { previewStaffImportUndo, undoStaffImport } from "./import-undo.server";

const database = vi.hoisted(() => ({
  $queryRaw: vi.fn(),
  $transaction: vi.fn(),
  asset: { findMany: vi.fn(), delete: vi.fn(), update: vi.fn() },
  ioioWriteOperation: { findFirst: vi.fn(), updateMany: vi.fn() },
  ioioImportItem: { findFirst: vi.fn() },
  ioioArchivedItem: { findMany: vi.fn() },
  bookingModelRequest: { findMany: vi.fn() },
  bookingAsset: { findMany: vi.fn() },
  category: { findMany: vi.fn() },
  activityEvent: { findMany: vi.fn(), create: vi.fn(), createMany: vi.fn() },
  consumptionLog: { create: vi.fn() },
  user: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn() },
}));

// why: exercise the reversal service without mutating a shared PostgreSQL database.
vi.mock("~/database/db.server", () => ({ db: database }));

// why: staff sessions and permissions normally require the authenticated server boundary.
vi.mock("./access.server", () => ({
  requireIoioStaffAccess: () =>
    Promise.resolve({
      organizationId: "lab",
      userId: "staff",
    }),
}));

// why: test authorization outcomes without the database-backed role lookup.
vi.mock("~/utils/roles.server", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  requirePermission: vi.fn(),
}));

const request = {
  context: {} as Parameters<typeof previewStaffImportUndo>[0]["context"],
  request: new Request("http://localhost/staff/import"),
  operationId: "import-1",
};

const before = new Date("2026-10-25T13:00:00.000Z");
const after = new Date("2026-10-25T15:00:00.000Z");

function asset(id: string) {
  return {
    id,
    title: id === "existing" ? "Existing meter" : "New sensor",
    type: "QUANTITY_TRACKED",
    status: "AVAILABLE",
    quantity: 8,
    updatedAt: after,
    categoryId: "electronics",
    assetModelId: null,
    mainImage: null,
    mainImageStoragePath: id === "existing" ? "images/meter.webp" : null,
    thumbnailImage: null,
    thumbnailImageStoragePath: null,
    assetLocations: [],
    qrCodes: [],
    _count: {
      custody: 0,
      assetKits: 0,
      bookingAssets: 0,
      consumptionLogs: 0,
      notes: 0,
    },
  };
}

function item(id: string, row: number) {
  const update = id === "existing";
  return {
    rowKey: `row-${row}`,
    unitIndex: null,
    status: "DONE",
    targetAssetId: update ? null : id,
    expectedPrior: update
      ? {
          kind: "ASSET_UPDATE",
          action: "INCREASE_QUANTITY",
          assetId: id,
          before: { quantity: 3, categoryId: "electronics" },
          target: { quantity: 8 },
        }
      : { kind: "CREATE" },
    writtenState: {
      outcome: update ? "updated" : "created",
      assetId: id,
      undo: {
        previousUpdatedAt: update ? before.toISOString() : null,
        updatedAt: after.toISOString(),
        placements: [],
      },
    },
  };
}

function fixture(ids: string[]) {
  const rows = ids.map((id, index) => ({
    rowNumber: index + 1,
    title: asset(id).title,
  }));
  const description = JSON.stringify({
    proposal: { rows, source: { filename: "purchase.pdf" } },
    result: { imported: true },
  });
  const operation = {
    status: "SUCCEEDED",
    completedAt: after,
    proposalSha256: "original-hash",
    description,
    importItems: ids.map((id, index) => item(id, index + 1)),
  };
  database.ioioWriteOperation.findFirst.mockResolvedValue(operation);
  database.asset.findMany.mockResolvedValue(ids.map(asset));
  database.ioioWriteOperation.updateMany.mockImplementation(({ data }) => {
    Object.assign(operation, data);
    return Promise.resolve({ count: 1 });
  });
  return operation;
}

beforeEach(() => {
  vi.resetAllMocks();
  database.$transaction.mockImplementation((work) => work(database));
  database.$queryRaw.mockResolvedValue([]);
  for (const model of [
    database.ioioArchivedItem,
    database.bookingModelRequest,
    database.bookingAsset,
    database.category,
    database.activityEvent,
  ])
    model.findMany.mockResolvedValue([]);
  database.user.findUnique.mockResolvedValue({ displayName: "Staff Member" });
  database.user.findUniqueOrThrow.mockResolvedValue({
    displayName: "Staff Member",
  });
});

describe("undoing a completed inventory import", () => {
  it("removes unused newly created stock and keeps an auditable original import", async () => {
    const operation = fixture(["new"]);
    const preview = await previewStaffImportUndo(request);

    expect(preview.changes).toEqual([
      { kind: "remove", assetId: "new", title: "New sensor", units: 8 },
    ]);
    expect(database.asset.delete).not.toHaveBeenCalled();
    const confirmation = preview.confirmation!;
    expect(
      (await undoStaffImport({ ...request, confirmation })).alreadyReverted
    ).toBe(true);
    expect(database.asset.delete).toHaveBeenCalledTimes(1);
    expect(database.asset.delete).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "new", organizationId: "lab" },
      })
    );
    expect(operation).toMatchObject({
      status: "REVERTED",
      proposalSha256: null,
      reviewedByUserId: "staff",
    });
    expect(JSON.parse(operation.description)).toMatchObject({
      proposal: {
        rows: [{ rowNumber: 1, title: "New sensor" }],
        source: { filename: "purchase.pdf" },
      },
      result: { imported: true },
      reversal: {
        userId: "staff",
        staffName: "Staff Member",
        originalProposalSha256: "original-hash",
        at: expect.any(String),
      },
    });

    expect(
      (await undoStaffImport({ ...request, confirmation })).alreadyReverted
    ).toBe(true);
    expect(database.asset.delete).toHaveBeenCalledTimes(1);
  });

  it("restores the recorded quantity without modifying image, category or location", async () => {
    fixture(["existing"]);
    const preview = await previewStaffImportUndo(request);
    expect(preview.changes).toEqual([
      {
        kind: "quantity",
        assetId: "existing",
        title: "Existing meter",
        from: 8,
        to: 3,
      },
    ]);
    await undoStaffImport({ ...request, confirmation: preview.confirmation! });
    expect(database.asset.update).toHaveBeenCalledExactlyOnceWith({
      where: { id: "existing", organizationId: "lab" },
      data: { quantity: 3 },
    });
    expect(database.consumptionLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          assetId: "existing",
          quantity: 5,
          category: "ADJUSTMENT",
          userId: "staff",
        }),
      })
    );
    expect(database.asset.delete).not.toHaveBeenCalled();
  });

  it("blocks the whole reversal when any item changes after confirmation", async () => {
    fixture(["new", "existing"]);
    const preview = await previewStaffImportUndo(request);
    database.asset.findMany.mockResolvedValue([
      asset("new"),
      {
        ...asset("existing"),
        quantity: 9,
        updatedAt: new Date("2026-10-26T17:00:00.000Z"),
      },
    ]);

    const result = await undoStaffImport({
      ...request,
      confirmation: preview.confirmation!,
    });
    expect(result.conflicts).toEqual([
      expect.stringMatching(/Existing meter.*modified/iu),
    ]);
    expect(database.asset.delete).not.toHaveBeenCalled();
    expect(database.asset.update).not.toHaveBeenCalled();
    expect(database.ioioWriteOperation.updateMany).not.toHaveBeenCalled();
  });

  it.each(["new", "existing"])(
    "blocks %s when there is a loan or reservation",
    async (id) => {
      fixture([id]);
      database.bookingAsset.findMany.mockResolvedValue([{ assetId: id }]);

      const preview = await previewStaffImportUndo(request);
      expect(preview.confirmation).toBeNull();
      expect(preview.conflicts).toEqual([
        expect.stringMatching(/active loan.*reservation/iu),
      ]);
      expect(database.asset.delete).not.toHaveBeenCalled();
      expect(database.asset.update).not.toHaveBeenCalled();
    }
  );

  it("protects the booking history of a newly imported asset after it is returned", async () => {
    fixture(["new"]);
    database.asset.findMany.mockResolvedValue([
      { ...asset("new"), _count: { bookingAssets: 1 } },
    ]);
    expect(await previewStaffImportUndo(request)).toMatchObject({
      confirmation: null,
      conflicts: [expect.stringMatching(/borrowing.*preserved/iu)],
    });
  });

  it("leaves an older quantity change with incomplete provenance unresolved", async () => {
    const operation = fixture(["existing"]);
    // The historical ledger recorded a quantity but lacks the version it wrote.
    Reflect.deleteProperty(operation.importItems[0].writtenState, "undo");
    expect(await previewStaffImportUndo(request)).toMatchObject({
      confirmation: null,
      conflicts: [expect.stringMatching(/lacks evidence/iu)],
    });
  });

  it("does not expose imports outside the authenticated staff member and workspace", async () => {
    await expect(previewStaffImportUndo(request)).rejects.toMatchObject({
      status: 404,
    });
    expect(database.ioioWriteOperation.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "import-1",
          userId: "staff",
          organizationId: "lab",
          operationType: "INVENTORY_IMPORT",
        },
      })
    );
    expect(database.asset.findMany).not.toHaveBeenCalled();
  });
});
