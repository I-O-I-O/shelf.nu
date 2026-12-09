import { z } from "zod";

export const importUndoPlacements = z.array(
  z.object({
    id: z.string(),
    locationId: z.string(),
    quantity: z.number().int(),
    assetKitId: z.string().nullable(),
    updatedAt: z.string().datetime(),
  })
);

export const importUndoEvidence = z.object({
  previousUpdatedAt: z.string().datetime().nullable(),
  updatedAt: z.string().datetime(),
  placements: importUndoPlacements,
});

export type ImportUndoEvidence = z.infer<typeof importUndoEvidence>;
export type ImportUndoPlacement = z.infer<typeof importUndoPlacements>[number];

export function importUndoAssetEvidence(
  asset: {
    updatedAt: Date;
    assetLocations: Array<
      Omit<ImportUndoPlacement, "updatedAt"> & { updatedAt: Date }
    >;
  },
  previousUpdatedAt: Date | null
): ImportUndoEvidence | undefined {
  if (!asset.updatedAt) return undefined;
  return {
    updatedAt: asset.updatedAt.toISOString(),
    previousUpdatedAt: previousUpdatedAt?.toISOString() ?? null,
    placements: asset.assetLocations
      .map((placement) => ({
        id: placement.id,
        locationId: placement.locationId,
        quantity: placement.quantity,
        assetKitId: placement.assetKitId,
        updatedAt: placement.updatedAt.toISOString(),
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  };
}

export type ImportReversal = {
  at: string;
  staffName: string | null;
};

export const importReversal = z.object({
  at: z.string().datetime(),
  staffName: z.string().nullable(),
});

export type ImportUndoChange =
  | { kind: "remove"; assetId: string; title: string; units: number }
  | {
      kind: "quantity";
      assetId: string;
      title: string;
      from: number;
      to: number;
    }
  | {
      kind: "category";
      assetId: string;
      title: string;
      category: string | null;
    };

export type ImportUndoPreview = {
  changes: ImportUndoChange[];
  conflicts: string[];
  confirmation: string | null;
  alreadyReverted: boolean;
};
