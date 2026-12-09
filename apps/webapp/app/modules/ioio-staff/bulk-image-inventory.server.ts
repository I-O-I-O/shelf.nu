import { createHash } from "node:crypto";
import { z } from "zod";
import { db } from "~/database/db.server";
import { getIoioArchivedItemIds } from "./archive.server";
import {
  hasSearchableIdentity,
  productEvidenceSchema,
} from "./bulk-image-discovery.server";

const imageFields = {
  thumbnailImage: true,
  thumbnailImageStoragePath: true,
} as const;

export const missingAssetImage = {
  mainImage: null,
  mainImageStoragePath: null,
  thumbnailImage: null,
  thumbnailImageStoragePath: null,
} as const;

export const missingModelImage = {
  image: null,
  imageStoragePath: null,
  thumbnailImage: null,
  thumbnailImageStoragePath: null,
} as const;

function hasImage(fields: Record<string, string | null>) {
  return Object.values(fields).some(Boolean);
}

const importDescriptionSchema = z.object({
  proposal: z.object({ rows: z.array(z.unknown()) }),
});

const importedRowSchema = productEvidenceSchema.extend({
  rowNumber: z.number(),
});

const targetSchema = z.object({
  id: z.string(),
  title: z.string(),
  reviewAssetId: z.string(),
  kind: z.enum(["asset", "model"]),
});

export const productGroupSchema = z.object({
  evidence: productEvidenceSchema,
  targets: z.array(targetSchema),
  donors: z.array(
    z.object({
      id: z.string(),
      path: z.string(),
      bucket: z.enum(["assets", "files"]),
    })
  ),
});

export type ProductGroup = z.infer<typeof productGroupSchema>;

export function exactProductKey(evidence: ProductGroup["evidence"]) {
  const part = (value?: string | null) =>
    value?.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase() || "";
  const brand = part(evidence.manufacturer);
  const title = part(evidence.title);
  const mpn = part(evidence.manufacturerPartNumber);
  const supplier = part(evidence.supplierName);
  const sku = part(evidence.supplierPartNumber);
  const model =
    brand && title.startsWith(brand + " ")
      ? title.slice(brand.length + 1)
      : title;
  if (brand && mpn) return JSON.stringify(["mpn", brand, mpn, model]);
  if (supplier && sku)
    return JSON.stringify(["sku", supplier, sku, brand, title]);
  return brand && model && model !== brand
    ? JSON.stringify(["model", brand, model])
    : null;
}

function readImportRows(description: string) {
  try {
    const { proposal } = importDescriptionSchema.parse(JSON.parse(description));
    const rows = new Map<number, ProductGroup["evidence"]>();
    for (const raw of proposal.rows) {
      const row = importedRowSchema.safeParse(raw);
      if (row.success) {
        const { rowNumber, ...evidence } = row.data;
        rows.set(rowNumber, evidence);
      }
    }
    return rows;
  } catch {
    return new Map<number, ProductGroup["evidence"]>();
  }
}

export async function listMissingProductImages(organizationId: string) {
  const archived = await getIoioArchivedItemIds({
    organizationId,
    itemType: "ASSET",
  });
  const [assets, operations] = await Promise.all([
    db.asset.findMany({
      where: { organizationId, id: { notIn: archived } },
      select: {
        id: true,
        title: true,
        mainImage: true,
        mainImageStoragePath: true,
        ...imageFields,
        assetModel: {
          select: {
            id: true,
            organizationId: true,
            name: true,
            image: true,
            imageStoragePath: true,
            ...imageFields,
          },
        },
      },
      orderBy: { id: "asc" },
    }),
    db.ioioWriteOperation.findMany({
      where: {
        organizationId,
        operationType: "INVENTORY_IMPORT",
        status: { not: "REVERTED" },
        importItems: { some: { status: "DONE", unitIndex: null } },
      },
      orderBy: { createdAt: "desc" },
      select: {
        description: true,
        importItems: {
          where: { status: "DONE", unitIndex: null },
          select: { rowKey: true, targetAssetId: true, writtenState: true },
        },
      },
    }),
  ]);

  const evidenceByAsset = new Map<string, ProductGroup["evidence"]>();
  const evidenceByModel = new Map<string, ProductGroup["evidence"]>();
  for (const operation of operations) {
    const rows = readImportRows(operation.description);
    for (const item of operation.importItems) {
      const evidence = rows.get(Number(/^row-(\d+)$/.exec(item.rowKey)?.[1]));
      if (!evidence) continue;
      const state = z
        .object({
          assetModelId: z.string().optional(),
          assetId: z.string().optional(),
        })
        .safeParse(item.writtenState);
      const modelId = state.success ? state.data.assetModelId : null;
      if (modelId && !evidenceByModel.has(modelId)) {
        evidenceByModel.set(modelId, evidence);
      }
      const assetId =
        item.targetAssetId ?? (state.success ? state.data.assetId : null);
      if (assetId && !evidenceByAsset.has(assetId)) {
        evidenceByAsset.set(assetId, evidence);
      }
    }
  }

  const groups = new Map<string, ProductGroup>();
  for (const asset of assets) {
    const { id, title, assetModel, ...assetImages } = asset;
    const model =
      assetModel?.organizationId === organizationId ? assetModel : null;
    const evidence = (model
      ? evidenceByModel.get(model.id)
      : evidenceByAsset.get(id)) ?? { title: model?.name ?? title };
    // A rename can invalidate historical product evidence.
    const currentTitle = model?.name ?? title;
    const currentEvidence =
      evidence.title.trim().toLowerCase() === currentTitle.trim().toLowerCase()
        ? evidence
        : { title: currentTitle };
    const key =
      exactProductKey(currentEvidence) ??
      (model
        ? "model:" + model.id
        : hasSearchableIdentity(currentEvidence)
        ? "verified-title:" + title.normalize("NFKC").trim().toLowerCase()
        : "asset:" + id);
    const group = groups.get(key) ?? {
      evidence: currentEvidence,
      targets: [],
      donors: [],
    };
    groups.set(key, group);

    if (model) {
      const { id: modelId, name, organizationId: _org, ...modelImages } = model;
      if (
        model.imageStoragePath &&
        !group.donors.some((item) => item.id === modelId)
      ) {
        group.donors.push({
          id: modelId,
          path: model.imageStoragePath,
          bucket: "files",
        });
      }
      if (
        !hasImage(assetImages) &&
        !hasImage(modelImages) &&
        !group.targets.some((item) => item.id === modelId)
      ) {
        group.targets.push({
          id: modelId,
          title: name,
          reviewAssetId: id,
          kind: "model",
        });
      }
    } else if (!hasImage(assetImages)) {
      group.targets.push({ id, title, reviewAssetId: id, kind: "asset" });
    }
    if (asset.mainImageStoragePath)
      group.donors.push({
        id,
        path: asset.mainImageStoragePath,
        bucket: "assets",
      });
  }

  // A changed reuse grant can make a previously unresolved product eligible.
  const permissionFingerprint = createHash("sha256")
    .update(process.env.IOIO_BULK_IMAGE_PERMISSIONS ?? "")
    .digest("hex");
  return [...groups.entries()].flatMap(([key, group]) =>
    group.targets.length
      ? [
          {
            ...group,
            key: createHash("sha256")
              .update(
                JSON.stringify([
                  "v3",
                  permissionFingerprint,
                  key,
                  group.evidence,
                ])
              )
              .digest("hex"),
          },
        ]
      : []
  );
}
