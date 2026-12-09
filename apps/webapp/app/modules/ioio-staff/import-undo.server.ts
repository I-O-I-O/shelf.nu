import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "~/database/db.server";
import { recordEvents } from "~/modules/activity-event/service.server";
import type { ActivityEventInput } from "~/modules/activity-event/types";
import { deleteAssetInTransaction } from "~/modules/asset/service.server";
import { createConsumptionLog } from "~/modules/consumption-log/service.server";
import { ShelfError } from "~/utils/error";
import {
  PermissionAction,
  PermissionEntity,
} from "~/utils/permissions/permission.data";
import { requirePermission } from "~/utils/roles.server";
import { requireIoioStaffAccess } from "./access.server";
import {
  importUndoAssetEvidence,
  importUndoEvidence,
  type ImportUndoChange,
  type ImportUndoPreview,
} from "./import-undo";
import { STAFF_IMPORT_OPERATION } from "./inventory-import.server";

type Tx = Parameters<Parameters<typeof db.$transaction>[0]>[0];
type StaffRequest = Parameters<typeof requireIoioStaffAccess>[0];
const activeBooking = ["DRAFT", "RESERVED", "ONGOING", "OVERDUE"] as const;

const storedImport = z
  .object({
    proposal: z
      .object({
        rows: z.array(z.object({ rowNumber: z.number() }).passthrough()),
      })
      .passthrough(),
  })
  .passthrough();
const writtenRow = z.object({
  outcome: z.enum([
    "created",
    "updated",
    "reused",
    "no_change",
    "individual_units",
  ]),
  assetId: z.string().optional(),
  assetIds: z.array(z.string()).optional(),
  undo: importUndoEvidence.optional(),
});
const priorUpdate = z.object({
  kind: z.literal("ASSET_UPDATE"),
  assetId: z.string(),
  action: z.enum(["INCREASE_QUANTITY", "UPDATE_QUANTITY", "UPDATE_CATEGORY"]),
  before: z.object({
    quantity: z.number().int().nullable(),
    categoryId: z.string().nullable(),
  }),
  target: z.object({
    quantity: z.number().int().optional(),
    categoryId: z.string().optional(),
  }),
});
type UndoEntry = {
  rowKey: string;
  evidence: z.infer<typeof importUndoEvidence>;
  prior: z.infer<typeof priorUpdate> | null;
};

const assetSelect = {
  id: true,
  title: true,
  type: true,
  status: true,
  updatedAt: true,
  quantity: true,
  categoryId: true,
  assetModelId: true,
  thumbnailImage: true,
  thumbnailImageStoragePath: true,
  mainImage: true,
  mainImageStoragePath: true,
  assetLocations: {
    select: {
      id: true,
      locationId: true,
      quantity: true,
      assetKitId: true,
      updatedAt: true,
    },
  },
  qrCodes: {
    select: { batchId: true, _count: { select: { scans: true } } },
  },
  _count: {
    select: {
      custody: true,
      notes: true,
      barcodes: true,
      reports: true,
      tags: true,
      customFields: true,
      bookingAssets: true,
      consumptionLogs: true,
      reminders: true,
      auditEntries: true,
      auditScans: true,
      assetKits: true,
      purchaseItems: true,
    },
  },
} as const;

function conflict(message: string, status: 404 | 409 = 409) {
  return new ShelfError({
    cause: null,
    label: "Assets",
    message,
    status,
    shouldBeCaptured: false,
  });
}

async function makePlan(
  tx: Tx,
  scope: { operationId: string; organizationId: string; userId: string },
  lock: boolean
) {
  const { operationId, organizationId, userId } = scope;
  const where = {
    id: operationId,
    organizationId,
    userId,
    operationType: STAFF_IMPORT_OPERATION,
  };
  if (lock)
    await tx.$queryRaw`
    SELECT id FROM "IoioWriteOperation"
    WHERE id = ${operationId} AND "organizationId" = ${organizationId}
      AND "userId" = ${userId} AND "operationType" = ${STAFF_IMPORT_OPERATION}
    FOR UPDATE
  `;
  const operation = await tx.ioioWriteOperation.findFirst({
    where,
    select: {
      status: true,
      completedAt: true,
      description: true,
      proposalSha256: true,
      importItems: {
        select: {
          rowKey: true,
          unitIndex: true,
          status: true,
          targetAssetId: true,
          expectedPrior: true,
          writtenState: true,
        },
      },
    },
  });
  if (!operation) throw conflict("This import is no longer available.", 404);
  const preview: ImportUndoPreview = {
    changes: [],
    conflicts: [],
    confirmation: null,
    alreadyReverted: operation.status === "REVERTED",
  };
  if (preview.alreadyReverted) return { preview, operation, where };
  if (
    !["SUCCEEDED", "PARTIAL"].includes(operation.status) ||
    !operation.completedAt
  ) {
    preview.conflicts.push("Finish the import before undoing it.");
    return { preview, operation, where };
  }

  const stored = storedImport.safeParse(JSON.parse(operation.description));
  const rows = new Set(
    stored.success
      ? stored.data.proposal.rows.map(({ rowNumber }) => `row-${rowNumber}`)
      : []
  );
  const roots = operation.importItems.filter((item) => item.unitIndex === null);
  const rootByKey = new Map(roots.map((item) => [item.rowKey, item]));
  if (
    !rows.size ||
    rows.size !== roots.length ||
    roots.some(
      (item) =>
        !rows.has(item.rowKey) || !["DONE", "SKIPPED"].includes(item.status)
    ) ||
    operation.importItems.some(
      (item) =>
        item.unitIndex !== null &&
        (item.status !== "DONE" ||
          rootByKey.get(item.rowKey)?.status !== "DONE")
    )
  ) {
    preview.conflicts.push(
      "The import ledger does not prove that all rows finished."
    );
    return { preview, operation, where };
  }

  const groups = new Map<string, UndoEntry[]>();
  for (const item of operation.importItems.filter(
    (entry) => entry.status === "DONE"
  )) {
    const written = writtenRow.safeParse(item.writtenState);
    const state = written.success ? written.data : null;
    if (state?.outcome === "individual_units") {
      const expected = operation.importItems
        .filter(
          (child) => child.unitIndex !== null && child.rowKey === item.rowKey
        )
        .map((child) => child.targetAssetId)
        .sort();
      if (
        !expected.length ||
        JSON.stringify(expected) !==
          JSON.stringify([...(state.assetIds ?? [])].sort())
      )
        preview.conflicts.push(
          `${item.rowKey}: physical units do not match the saved ledger.`
        );
      continue;
    }
    if (state?.outcome === "reused" || state?.outcome === "no_change") continue;
    if (
      !state?.assetId ||
      !state.undo ||
      (state.outcome === "created" &&
        (item.targetAssetId !== state.assetId ||
          state.undo.previousUpdatedAt !== null))
    ) {
      preview.conflicts.push(
        `${item.rowKey}: the saved import lacks evidence for a safe reversal.`
      );
      continue;
    }
    const prior = priorUpdate.safeParse(item.expectedPrior);
    if (
      state.outcome === "updated" &&
      (!prior.success ||
        prior.data.assetId !== state.assetId ||
        !state.undo.previousUpdatedAt)
    ) {
      preview.conflicts.push(
        `${item.rowKey}: the previous quantity or category cannot be verified.`
      );
      continue;
    }
    const group = groups.get(state.assetId) ?? [];
    group.push({
      rowKey: item.rowKey,
      evidence: state.undo,
      prior: state.outcome === "updated" && prior.success ? prior.data : null,
    });
    groups.set(state.assetId, group);
  }

  const assetWhere = { organizationId, id: { in: [...groups.keys()].sort() } };
  if (lock && assetWhere.id.in.length) {
    // Booking writers use these model locks when claiming unnamed stock.
    // Read reservations after acquiring both model and asset locks.
    await tx.$queryRaw`
      SELECT id FROM "AssetModel"
      WHERE "organizationId" = ${organizationId} AND id IN (
        SELECT "assetModelId" FROM "Asset"
        WHERE "organizationId" = ${organizationId}
          AND id IN (${Prisma.join(assetWhere.id.in)})
      )
      ORDER BY id COLLATE "C" FOR UPDATE
    `;
    await tx.$queryRaw`
      SELECT id FROM "Asset"
      WHERE "organizationId" = ${organizationId}
        AND id IN (${Prisma.join(assetWhere.id.in)})
      ORDER BY id COLLATE "C" FOR UPDATE
    `;
  }
  const assets = await tx.asset.findMany({
    where: assetWhere,
    select: assetSelect,
  });
  const assetsById = new Map(assets.map((asset) => [asset.id, asset]));
  const modelIds = assets.flatMap(({ assetModelId }) =>
    assetModelId ? [assetModelId] : []
  );
  const modelReservations = await tx.bookingModelRequest.findMany({
    where: {
      assetModelId: { in: modelIds },
      booking: { organizationId, status: { in: [...activeBooking] } },
    },
    select: { assetModelId: true },
    distinct: ["assetModelId"],
  });
  const modelsReserved = new Set(
    modelReservations.map(({ assetModelId }) => assetModelId)
  );
  const archived = await tx.ioioArchivedItem.findMany({
    where: {
      organizationId,
      itemType: "ASSET",
      itemId: assetWhere.id,
      restoredAt: null,
    },
    select: { itemId: true },
  });
  const archivedIds = new Set(archived.map(({ itemId }) => itemId));
  const assignedBookings = await tx.bookingAsset.findMany({
    where: {
      asset: { organizationId },
      assetId: assetWhere.id,
      booking: { organizationId, status: { in: [...activeBooking] } },
    },
    select: { assetId: true },
    distinct: ["assetId"],
  });
  const assetsReserved = new Set(
    assignedBookings.map(({ assetId }) => assetId)
  );
  const createdIds = [...groups].flatMap(([id, entries]) =>
    entries.some(({ prior }) => !prior) ? [id] : []
  );
  const activity = await tx.activityEvent.findMany({
    where: {
      organizationId,
      assetId: { in: createdIds },
      action: { not: "ASSET_CREATED" },
    },
    select: { assetId: true },
    distinct: ["assetId"],
  });
  const assetsWithHistory = new Set(activity.map(({ assetId }) => assetId));
  const otherImports = createdIds.length
    ? await tx.$queryRaw<{ assetId: string }[]>`
        SELECT DISTINCT COALESCE(i."targetAssetId", i."writtenState"->>'assetId') AS "assetId"
        FROM "IoioImportItem" i
        JOIN "IoioWriteOperation" o
          ON o.id = i."operationId" AND o."organizationId" = i."organizationId"
        WHERE i."organizationId" = ${organizationId}
          AND i."operationId" <> ${operationId}
          AND i.status = 'DONE'
          AND o.status <> 'REVERTED'
          AND COALESCE(i."targetAssetId", i."writtenState"->>'assetId') IN (${Prisma.join(
            createdIds
          )})
      `
    : [];
  const assetsReused = new Set(otherImports.map(({ assetId }) => assetId));

  const categoryIds = [
    ...new Set(
      [...groups.values()]
        .flat()
        .flatMap(({ prior }) =>
          prior?.action === "UPDATE_CATEGORY" && prior.before.categoryId
            ? [prior.before.categoryId]
            : []
        )
    ),
  ];
  const categories = await tx.category.findMany({
    where: { organizationId, id: { in: categoryIds } },
    select: { id: true, name: true },
  });
  const archivedCategories = await tx.ioioArchivedItem.findMany({
    where: {
      organizationId,
      itemType: "CATEGORY",
      itemId: { in: categoryIds },
      restoredAt: null,
    },
    select: { itemId: true },
  });
  const archivedCategoryIds = new Set(
    archivedCategories.map(({ itemId }) => itemId)
  );
  const categoriesById = new Map(
    categories
      .filter(({ id }) => !archivedCategoryIds.has(id))
      .map(({ id, name }) => [id, name])
  );
  const changes: Array<
    ImportUndoChange & {
      categoryId?: string | null;
      currentCategoryId?: string | null;
    }
  > = [];

  for (const [assetId, entries] of [...groups.entries()].sort(([a], [b]) =>
    a.localeCompare(b)
  )) {
    const asset = assetsById.get(assetId);
    if (!asset) {
      preview.conflicts.push(
        `${entries[0].rowKey}: the imported asset is no longer in inventory.`
      );
      continue;
    }
    const blocker = (message: string) =>
      preview.conflicts.push(`${asset.title}: ${message}`);
    const created = entries.some(({ prior }) => !prior);
    if (
      asset.status !== "AVAILABLE" ||
      asset._count.custody ||
      assetsReserved.has(assetId) ||
      (asset.assetModelId && modelsReserved.has(asset.assetModelId))
    ) {
      blocker("has an active loan, custody assignment or reservation.");
      continue;
    }
    if (asset._count.assetKits || archivedIds.has(assetId)) {
      blocker("belongs to a kit or has been archived.");
      continue;
    }
    entries.sort((a, b) =>
      b.evidence.updatedAt.localeCompare(a.evidence.updatedAt)
    );
    const current = importUndoAssetEvidence(asset, null);
    const latest = entries[0].evidence;
    if (
      !current ||
      latest.updatedAt !== current.updatedAt ||
      JSON.stringify(latest.placements) !==
        JSON.stringify(current.placements) ||
      entries.some(
        (entry, index) =>
          index > 0 &&
          (entries[index - 1].evidence.previousUpdatedAt !==
            entry.evidence.updatedAt ||
            JSON.stringify(entry.evidence.placements) !==
              JSON.stringify(latest.placements))
      )
    ) {
      blocker("was modified after the import or between its rows.");
      continue;
    }

    if (created) {
      if (
        entries.length !== 1 ||
        assetsReused.has(assetId) ||
        assetsWithHistory.has(assetId) ||
        Object.values(asset._count).some(Boolean) ||
        asset.qrCodes.some((qr) => qr.batchId || qr._count.scans) ||
        asset.mainImage ||
        asset.mainImageStoragePath ||
        asset.thumbnailImage ||
        asset.thumbnailImageStoragePath
      ) {
        blocker(
          "has other import, borrowing, scan or inventory records that must be preserved."
        );
        continue;
      }
      changes.push({
        kind: "remove",
        assetId,
        title: asset.title,
        units: asset.quantity ?? 1,
      });
      continue;
    }

    let quantity = asset.quantity;
    let categoryId = asset.categoryId;
    let valid = true;
    for (const { prior } of entries) {
      if (
        !prior ||
        (prior.action === "UPDATE_CATEGORY" &&
          prior.target.categoryId !== categoryId) ||
        (prior.action !== "UPDATE_CATEGORY" &&
          (prior.target.quantity !== quantity ||
            prior.before.quantity === null))
      ) {
        valid = false;
        break;
      }
      if (prior.action === "UPDATE_CATEGORY")
        categoryId = prior.before.categoryId;
      else quantity = prior.before.quantity;
    }
    if (
      !valid ||
      (quantity !== null &&
        (quantity < 0 ||
          current.placements.reduce(
            (sum, placement) => sum + placement.quantity,
            0
          ) > quantity))
    ) {
      blocker(
        "the previous stock cannot be restored with the current inventory state."
      );
      continue;
    }
    if (
      categoryId !== asset.categoryId &&
      categoryId &&
      !categoriesById.has(categoryId)
    ) {
      blocker("the previous category is no longer available.");
      continue;
    }
    if (
      quantity !== null &&
      asset.quantity !== null &&
      quantity !== asset.quantity
    )
      changes.push({
        kind: "quantity",
        assetId,
        title: asset.title,
        from: asset.quantity,
        to: quantity,
      });
    if (categoryId !== asset.categoryId)
      changes.push({
        kind: "category",
        assetId,
        title: asset.title,
        category: categoryId ? categoriesById.get(categoryId) ?? null : null,
        categoryId,
        currentCategoryId: asset.categoryId,
      });
  }

  preview.changes = changes;
  if (!changes.length && !preview.conflicts.length)
    preview.conflicts.push("This import did not create or change inventory.");
  if (!preview.conflicts.length) {
    preview.confirmation = createHash("sha256")
      .update(
        JSON.stringify([
          scope,
          operation.proposalSha256,
          operation.completedAt,
          changes,
          [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)),
        ])
      )
      .digest("hex");
  }
  return { preview, operation, where, changes };
}

async function requireUndoPermissions(
  request: Request,
  userId: string,
  changes: ImportUndoChange[]
) {
  for (const action of new Set(
    changes.map(({ kind }) =>
      kind === "remove" ? PermissionAction.delete : PermissionAction.update
    )
  )) {
    await requirePermission({
      request,
      userId,
      entity: PermissionEntity.asset,
      action,
    });
  }
}

export async function previewStaffImportUndo(
  args: StaffRequest & { operationId: string }
) {
  const { organizationId, userId } = await requireIoioStaffAccess(args);
  const { preview } = await makePlan(
    db,
    { operationId: args.operationId, organizationId, userId },
    false
  );
  if (preview.confirmation)
    await requireUndoPermissions(args.request, userId, preview.changes);
  return preview;
}

export async function undoStaffImport(
  args: StaffRequest & { operationId: string; confirmation: string }
) {
  const { organizationId, userId } = await requireIoioStaffAccess(args);
  const scope = { operationId: args.operationId, organizationId, userId };
  const { preview: initial } = await makePlan(db, scope, false);
  if (!initial.confirmation) return initial;
  await requireUndoPermissions(args.request, userId, initial.changes);
  try {
    return await db.$transaction(
      async (tx) => {
        const {
          preview,
          operation,
          where,
          changes = [],
        } = await makePlan(tx, scope, true);
        if (preview.alreadyReverted || preview.conflicts.length) return preview;
        if (
          !preview.confirmation ||
          preview.confirmation !== args.confirmation ||
          preview.confirmation !== initial.confirmation
        ) {
          return {
            ...preview,
            confirmation: null,
            conflicts: [
              "Inventory changed after confirmation. Close this dialog and review the import again.",
            ],
          };
        }
        const events: ActivityEventInput[] = [];
        for (const change of changes) {
          const { assetId, kind } = change;
          const asset = { id: assetId, organizationId };
          const event = {
            organizationId,
            actorUserId: userId,
            entityType: "ASSET" as const,
            entityId: assetId,
            assetId,
          };
          if (kind === "remove") {
            await deleteAssetInTransaction(
              { ...asset, actorUserId: userId },
              tx
            );
          } else if (kind === "quantity") {
            await tx.asset.update({
              where: asset,
              data: { quantity: change.to },
            });
            await createConsumptionLog({
              assetId,
              userId,
              tx,
              category: "ADJUSTMENT",
              quantity: Math.abs(change.from - change.to),
              note: `Reverted inventory import ${args.operationId}`,
            });
            events.push({
              ...event,
              action: "ASSET_QUANTITY_CHANGED",
              field: "quantity",
              fromValue: change.from,
              toValue: change.to,
            });
          } else {
            await tx.asset.update({
              where: asset,
              data: { categoryId: change.categoryId },
            });
            events.push({
              ...event,
              action: "ASSET_CATEGORY_CHANGED",
              field: "categoryId",
              fromValue: change.currentCategoryId ?? null,
              toValue: change.categoryId ?? null,
            });
          }
        }
        await recordEvents(events, tx);
        const staff = await tx.user.findUniqueOrThrow({
          where: { id: userId },
          select: { displayName: true, firstName: true, lastName: true },
        });
        const now = new Date();
        const saved = await tx.ioioWriteOperation.updateMany({
          where: { ...where, status: operation.status },
          data: {
            status: "REVERTED",
            proposalSha256: null,
            reviewedByUserId: userId,
            reviewedAt: now,
            description: JSON.stringify({
              ...storedImport.parse(JSON.parse(operation.description)),
              reversal: {
                at: now.toISOString(),
                userId,
                originalProposalSha256: operation.proposalSha256,
                staffName:
                  staff.displayName ||
                  [staff.firstName, staff.lastName].filter(Boolean).join(" ") ||
                  null,
                changes,
              },
            }),
          },
        });
        if (saved.count !== 1)
          throw conflict("The import changed while it was being reversed.");
        return { ...preview, confirmation: null, alreadyReverted: true };
      },
      { isolationLevel: "ReadCommitted", timeout: 30_000 }
    );
  } catch (cause) {
    if (
      cause &&
      typeof cause === "object" &&
      "code" in cause &&
      ["P2034", "P2003", "P2025", "P2028"].includes(String(cause.code))
    ) {
      const current = await db.ioioWriteOperation.findFirst({
        where: {
          id: args.operationId,
          organizationId,
          userId,
          operationType: STAFF_IMPORT_OPERATION,
        },
        select: { status: true },
      });
      if (current?.status === "REVERTED") {
        return { ...initial, confirmation: null, alreadyReverted: true };
      }
      return {
        ...initial,
        confirmation: null,
        conflicts: [
          "Inventory changed during the reversal or the transaction timed out. No changes were saved. Review the import again.",
        ],
      };
    }
    throw cause;
  }
}
