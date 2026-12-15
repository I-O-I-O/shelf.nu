import { beforeEach, describe, expect, it, vi } from "vitest";
import { createActionArgs, createLoaderArgs } from "@mocks/remix";
import { ShelfError } from "~/utils/error";

const mocks = vi.hoisted(() => ({
  requireIoioStaffAccess: vi.fn(),
  requirePermission: vi.fn(),
  getStaffInventoryImportProposal: vi.fn(),
  getStaffInventoryImportDrafts: vi.fn(),
  saveStaffInventoryImportDraft: vi.fn(),
  revertStaffInventoryImportRow: vi.fn(),
  applyStaffInventoryImport: vi.fn(),
  skipStaffInventoryImportRow: vi.fn(),
  enqueueStaffInventoryImport: vi.fn(),
  processStaffImportImageUpload: vi.fn(),
  previewStaffImportUndo: vi.fn(),
  undoStaffImport: vi.fn(),
}));

// why: the route's authorization and proposal loader delegate to database-backed
// services; these route tests verify the staff gate and route wiring.
vi.mock("~/modules/ioio-staff/access.server", () => ({
  requireIoioStaffAccess: mocks.requireIoioStaffAccess,
}));
// why: the undo service separately tests ledger and dependency checks and
// writes. Here the boundary under test is the authenticated route dispatch.
vi.mock("~/modules/ioio-staff/import-undo.server", () => ({
  previewStaffImportUndo: mocks.previewStaffImportUndo,
  undoStaffImport: mocks.undoStaffImport,
}));
// why: image decoding is covered in the bounded image processor's unit tests;
// this route test verifies the staff-only upload intent and response wiring.
vi.mock("~/modules/ioio-staff/product-enrichment.server", () => ({
  IMPORT_IMAGE_SOURCE_MAX_BYTES: 8 * 1024 * 1024,
  processStaffImportImageUpload: mocks.processStaffImportImageUpload,
}));
vi.mock("~/utils/roles.server", () => ({
  requirePermission: mocks.requirePermission,
}));
vi.mock("~/modules/ioio-staff/inventory-import.server", () => ({
  applyStaffInventoryImport: mocks.applyStaffInventoryImport,
  skipStaffInventoryImportRow: mocks.skipStaffInventoryImportRow,
  cancelStaffInventoryImport: vi.fn(),
  getStaffInventoryImportProposal: mocks.getStaffInventoryImportProposal,
  getStaffInventoryImportDrafts: mocks.getStaffInventoryImportDrafts,
  saveStaffInventoryImportDraft: mocks.saveStaffInventoryImportDraft,
  revertStaffInventoryImportRow: mocks.revertStaffInventoryImportRow,
}));
// why: the route test verifies upload dispatch without persisting PDFs or starting background inference.
vi.mock("~/modules/ioio-staff/inventory-import-jobs.server", () => ({
  enqueueStaffInventoryImport: mocks.enqueueStaffInventoryImport,
  readStaffInventoryImportJob: vi.fn(),
  findActiveStaffInventoryImportJob: vi.fn().mockResolvedValue(null),
}));

import { action, loader } from "~/routes/_layout+/staff.import";

describe("staff inventory import route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireIoioStaffAccess.mockResolvedValue({
      organizationId: "org-1",
      userId: "staff-1",
    });
    mocks.requirePermission.mockResolvedValue({});
    mocks.getStaffInventoryImportDrafts.mockResolvedValue([]);
    mocks.enqueueStaffInventoryImport.mockResolvedValue({
      operationId: "analysis-job-1",
    });
  });

  it("routes draft removal separately from inventory Apply", async () => {
    mocks.skipStaffInventoryImportRow.mockResolvedValue({
      operationId: "operation-1",
      rowNumber: 45,
    });
    mocks.getStaffInventoryImportProposal.mockResolvedValue({
      operationId: "operation-1",
      proposalHash: "original-draft-hash",
      rows: [
        {
          title: "Arduino Nano",
          productUrl: "https://docs.arduino.cc/hardware/nano/",
          productImageProposal: {
            status: "IMAGE_FOUND",
            imageId: "legacy-review-image",
          },
          existingAssetModelImageUrl: "https://inventory.example/model.webp",
          acceptSuggestedImage: true,
        },
      ],
      ignoredRowNumbers: [45],
      appliedRowNumbers: Array.from({ length: 44 }, (_, index) => index + 1),
      reviewClosed: true,
    });
    const form = new FormData();
    form.set("intent", "skip-row");
    form.set("operationId", "operation-1");
    form.set("proposalHash", "hash");
    form.set("rowNumber", "45");
    const result = await action(
      createActionArgs({
        request: new Request("http://localhost/staff/import", {
          method: "POST",
          body: form,
        }),
        context: { getSession: () => ({ userId: "staff-1" }) } as never,
      })
    );
    expect(mocks.skipStaffInventoryImportRow).toHaveBeenCalledWith(
      expect.objectContaining({
        operationId: "operation-1",
        proposalHash: "hash",
        rowNumber: 45,
      })
    );
    expect(mocks.applyStaffInventoryImport).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      error: null,
      kind: "import-row-skipped",
      proposal: {
        ignoredRowNumbers: [45],
        reviewClosed: true,
        proposalHash: "original-draft-hash",
        rows: [
          {
            title: "Arduino Nano",
            productUrl: "https://docs.arduino.cc/hardware/nano/",
          },
        ],
      },
    });
    expect(JSON.stringify(result)).not.toContain("legacy-review-image");
    expect(JSON.stringify(result)).not.toContain(
      "inventory.example/model.webp"
    );
    expect(JSON.stringify(result)).not.toContain("acceptSuggestedImage");
  });

  it("requires staff access and renders the new-import state", async () => {
    const result = (await loader(
      createLoaderArgs({
        request: new Request("http://localhost/staff/import"),
        context: { getSession: () => ({ userId: "staff-1" }) } as never,
      })
    )) as {
      header: { title: string };
      importProposal: null;
      importNotice: null;
    };

    expect(mocks.requireIoioStaffAccess).toHaveBeenCalledOnce();
    expect(result.header.title).toBe("Import inventory");
    expect(result.importProposal).toBeNull();
    expect(result.importNotice).toBeNull();
  });

  it.each(["csv", "xlsx"])(
    "normalizes the old format=%s URL to the PDF import page",
    async (format) => {
      const result = await loader(
        createLoaderArgs({
          request: new Request(
            `http://localhost/staff/import?format=${format}`
          ),
          context: { getSession: () => ({ userId: "staff-1" }) } as never,
        })
      );

      expect(result).toBeInstanceOf(Response);
      expect((result as Response).status).toBe(302);
      expect((result as Response).headers.get("Location")).toBe(
        "/staff/import"
      );
      expect(mocks.getStaffInventoryImportDrafts).not.toHaveBeenCalled();
    }
  );

  it.each([1, 2, 20])(
    "queues a %s-item PDF without waiting for inference",
    async (_count) => {
      const form = new FormData();
      form.set("intent", "analyze-file");
      const file = new File(["%PDF-1.4"], "supplier-invoice.pdf", {
        type: "application/pdf",
      });
      form.set("file", file);

      const result = await action(
        createActionArgs({
          request: new Request("http://localhost/staff/import", {
            method: "POST",
            body: form,
          }),
          context: { getSession: () => ({ userId: "staff-1" }) } as never,
        })
      );

      expect(mocks.enqueueStaffInventoryImport).toHaveBeenCalledWith({
        context: expect.anything(),
        request: expect.any(Request),
        file: expect.any(File),
      });
      expect(mocks.applyStaffInventoryImport).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        error: null,
        kind: "import-job-queued",
        operationId: "analysis-job-1",
      });
    }
  );

  it("passes the canonical category-creation permission to the review UI", async () => {
    const result = (await loader(
      createLoaderArgs({
        request: new Request("http://localhost/staff/import"),
        context: { getSession: () => ({ userId: "staff-1" }) } as never,
      })
    )) as { canCreateCategory: boolean };

    expect(result.canCreateCategory).toBe(true);
    expect(mocks.requirePermission).toHaveBeenCalledOnce();
  });

  it("marks category creation unavailable when Shelf denies the permission", async () => {
    mocks.requirePermission.mockRejectedValue(new Error("Permission denied"));

    const result = (await loader(
      createLoaderArgs({
        request: new Request("http://localhost/staff/import"),
        context: { getSession: () => ({ userId: "staff-1" }) } as never,
      })
    )) as { canCreateCategory: boolean };

    expect(result.canCreateCategory).toBe(false);
  });

  it("loads a saved review proposal through the current IOIO import service", async () => {
    const proposal = { operationId: "operation-1", rows: [] };
    mocks.getStaffInventoryImportProposal.mockResolvedValue(proposal);

    const result = (await loader(
      createLoaderArgs({
        request: new Request(
          "http://localhost/staff/import?importOperation=operation-1"
        ),
        context: { getSession: () => ({ userId: "staff-1" }) } as never,
      })
    )) as unknown as { importProposal: typeof proposal };

    expect(mocks.getStaffInventoryImportProposal).toHaveBeenCalledWith({
      context: expect.anything(),
      request: expect.any(Request),
      operationId: "operation-1",
    });
    expect(result.importProposal).toEqual(proposal);
  });

  it("routes a confirmed Apply request to the shared import engine and returns its result", async () => {
    const resultData = {
      operationId: "operation-1",
      createdIds: ["asset-1"],
      updatedIds: [],
      reusedIds: [],
      failedRows: [],
      conflictRows: [],
      totalRows: 1,
      succeededRows: 1,
      failedRowsCount: 0,
      conflictedRowsCount: 0,
      ignoredRows: 0,
    };
    mocks.applyStaffInventoryImport.mockResolvedValue(resultData);
    mocks.getStaffInventoryImportProposal.mockResolvedValue({
      operationId: "operation-1",
      rows: [],
      appliedRowNumbers: [1],
    });
    const form = new FormData();
    form.set("intent", "apply-import");
    form.set("operationId", "operation-1");
    form.set("proposalHash", "reviewed-hash");
    const reviewedRows = [
      {
        rowNumber: 45,
        decision: "APPROVE",
        title: "Push buttons",
        quantity: 37,
        categoryId: "category-electronics",
        locationId: "bin-A3-10",
        productChoice: "NEW",
        type: "QUANTITY_TRACKED",
        acceptSuggestedImage: false,
      },
    ];
    form.set("reviewDecisions", JSON.stringify(reviewedRows));
    const request = new Request("http://localhost/staff/import", {
      method: "POST",
      body: form,
    });

    const result = await action(
      createActionArgs({
        request,
        context: { getSession: () => ({ userId: "staff-1" }) } as never,
      })
    );

    expect(mocks.applyStaffInventoryImport).toHaveBeenCalledWith(
      expect.objectContaining({
        operationId: "operation-1",
        proposalHash: "reviewed-hash",
        reviewDecisions: JSON.stringify(reviewedRows),
      })
    );
    expect(result).toMatchObject({
      error: null,
      kind: "import-complete",
      proposal: { appliedRowNumbers: [1] },
      result: resultData,
    });
  });

  it("routes a row Import request to scoped Apply", async () => {
    mocks.applyStaffInventoryImport.mockResolvedValue({
      operationId: "operation-1",
      createdIds: ["asset-1"],
      updatedIds: [],
      reusedIds: [],
      failedRows: [],
      conflictRows: [],
      totalRows: 1,
      succeededRows: 1,
      failedRowsCount: 0,
      conflictedRowsCount: 0,
      ignoredRows: 0,
    });
    const form = new FormData();
    form.set("intent", "apply-row");
    form.set("operationId", "operation-1");
    form.set("proposalHash", "reviewed-hash");
    form.set("rowNumber", "3");
    form.set("reviewDecisions", JSON.stringify([{ rowNumber: 3 }]));

    await action(
      createActionArgs({
        request: new Request("http://localhost/staff/import", {
          method: "POST",
          body: form,
        }),
        context: { getSession: () => ({ userId: "staff-1" }) } as never,
      })
    );

    expect(mocks.applyStaffInventoryImport).toHaveBeenCalledWith(
      expect.objectContaining({ applyOnlyRowNumber: 3 })
    );
  });

  it("returns selected-row readiness issues without turning them into an error", async () => {
    mocks.applyStaffInventoryImport.mockResolvedValue({
      status: "NEEDS_REVIEW",
      operationId: "operation-1",
      readyCount: 3,
      blockedCount: 2,
      blockedRows: [
        {
          rowNumber: 2,
          title: "Rigol DS1054Z",
          issues: [
            {
              code: "MISSING_LOCATION",
              message:
                "Choose a location for Rigol DS1054Z before importing it.",
            },
          ],
        },
      ],
    });
    const form = new FormData();
    form.set("intent", "apply-selected");
    form.set("operationId", "operation-1");
    form.set("proposalHash", "reviewed-hash");
    form.set("rowNumbers", "[2,3,4,5,6]");
    form.set("reviewDecisions", "[]");
    const result = await action(
      createActionArgs({
        request: new Request("http://localhost/staff/import", {
          method: "POST",
          body: form,
        }),
        context: { getSession: () => ({ userId: "staff-1" }) } as never,
      })
    );
    expect(mocks.applyStaffInventoryImport).toHaveBeenCalledWith(
      expect.objectContaining({ applyOnlyRowNumbers: [2, 3, 4, 5, 6] })
    );
    expect(result).toMatchObject({
      error: null,
      kind: "import-review-blocked",
      readyCount: 3,
      blockedCount: 2,
      blockedRows: [{ rowNumber: 2, issues: [{ code: "MISSING_LOCATION" }] }],
    });
  });

  it("saves review edits using the existing import operation", async () => {
    mocks.saveStaffInventoryImportDraft.mockResolvedValue({
      operationId: "operation-1",
      saved: true,
    });
    const form = new FormData();
    form.set("intent", "save-draft");
    form.set("operationId", "operation-1");
    form.set(
      "reviewDecisions",
      JSON.stringify([{ rowNumber: 2, decision: null }])
    );
    const result = await action(
      createActionArgs({
        request: new Request("http://localhost/staff/import", {
          method: "POST",
          body: form,
        }),
        context: { getSession: () => ({ userId: "staff-1" }) } as never,
      })
    );

    expect(mocks.saveStaffInventoryImportDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        operationId: "operation-1",
        reviewDecisions: expect.any(String),
      })
    );
    expect(result).toMatchObject({ error: null, kind: "import-draft-saved" });
  });

  it("rejects the retired image upload action without processing an image", async () => {
    const form = new FormData();
    form.set("intent", "process-import-image");
    form.set(
      "file",
      new File(["source"], "product.png", { type: "image/png" })
    );
    const result = await action(
      createActionArgs({
        request: new Request("http://localhost/staff/import", {
          method: "POST",
          body: form,
        }),
        context: { getSession: () => ({ userId: "staff-1" }) } as never,
      })
    );

    expect(result).toMatchObject({
      init: { status: 400 },
      data: {
        error: { message: "This import action is no longer available." },
      },
    });
    expect(mocks.processStaffImportImageUpload).not.toHaveBeenCalled();
    expect(mocks.applyStaffInventoryImport).not.toHaveBeenCalled();
  });

  it("returns the remaining proposal after a partial Apply", async () => {
    const resultData = {
      operationId: "operation-1",
      createdIds: ["asset-1"],
      updatedIds: [],
      reusedIds: [],
      failedRows: [],
      conflictRows: [],
      totalRows: 1,
      succeededRows: 1,
      failedRowsCount: 0,
      conflictedRowsCount: 0,
      ignoredRows: 0,
      remainingRows: 19,
    };
    const proposal = {
      operationId: "operation-1",
      rows: [],
      appliedRowNumbers: [2],
    };
    mocks.applyStaffInventoryImport.mockResolvedValue(resultData);
    mocks.getStaffInventoryImportProposal.mockResolvedValue(proposal);
    const form = new FormData();
    form.set("intent", "apply-import");
    form.set("operationId", "operation-1");
    form.set("proposalHash", "reviewed-hash");
    form.set(
      "reviewDecisions",
      JSON.stringify([{ rowNumber: 2, decision: "APPROVE" }])
    );

    const result = await action(
      createActionArgs({
        request: new Request("http://localhost/staff/import", {
          method: "POST",
          body: form,
        }),
        context: { getSession: () => ({ userId: "staff-1" }) } as never,
      })
    );

    expect(mocks.getStaffInventoryImportProposal).toHaveBeenCalledWith(
      expect.objectContaining({ operationId: "operation-1" })
    );
    expect(result).toMatchObject({
      error: null,
      kind: "import-partial",
      proposal,
      result: resultData,
    });
  });

  it("passes the verified plan token to the completed import reversal", async () => {
    const confirmation = "a".repeat(64);
    mocks.undoStaffImport.mockResolvedValue({ alreadyReverted: true });
    const result = await action(
      createActionArgs({
        request: new Request("http://localhost/staff/import", {
          method: "POST",
          body: new URLSearchParams({
            intent: "undo-import",
            operationId: "operation-1",
            confirmation,
          }),
        }),
      })
    );
    expect(result).toMatchObject({
      error: null,
      kind: "import-undo-result",
      preview: { alreadyReverted: true },
    });
    expect(mocks.undoStaffImport).toHaveBeenCalledWith(
      expect.objectContaining({ operationId: "operation-1", confirmation })
    );
    expect(mocks.applyStaffInventoryImport).not.toHaveBeenCalled();
  });

  it.each(["preview-undo-import", "undo-import"])(
    "blocks a student before dispatching %s",
    async (intent) => {
      mocks.requireIoioStaffAccess.mockRejectedValueOnce(
        new ShelfError({
          cause: null,
          message: "Available to staff only.",
          label: "Permission",
          status: 403,
          shouldBeCaptured: false,
        })
      );
      const result = await action(
        createActionArgs({
          request: new Request("http://localhost/staff/import", {
            method: "POST",
            body: new URLSearchParams({
              intent,
              operationId: "operation-1",
              confirmation: "a".repeat(64),
            }),
          }),
        })
      );
      expect(result).toMatchObject({ init: { status: 403 } });
      expect(mocks.previewStaffImportUndo).not.toHaveBeenCalled();
      expect(mocks.undoStaffImport).not.toHaveBeenCalled();
    }
  );

  it.each(["revert-row", "revert-selected"])(
    "rejects retired destructive import intent %s without calling a mutation service",
    async (intent) => {
      const form = new FormData();
      form.set("intent", intent);
      form.set("operationId", "operation-1");
      form.set("rowNumber", "3");
      form.set("rowNumbers", "[1,3]");
      const result = await action(
        createActionArgs({
          request: new Request("http://localhost/staff/import", {
            method: "POST",
            body: form,
          }),
          context: { getSession: () => ({ userId: "staff-1" }) } as never,
        })
      );
      expect(result).toMatchObject({
        data: {
          error: { message: expect.stringContaining("cannot delete or undo") },
        },
        init: { status: 403 },
      });
      expect(mocks.revertStaffInventoryImportRow).not.toHaveBeenCalled();
      expect(mocks.applyStaffInventoryImport).not.toHaveBeenCalled();
    }
  );
});
