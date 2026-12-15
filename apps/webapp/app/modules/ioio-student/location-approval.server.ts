import type { Asset, Location } from "@prisma/client";
import { db } from "~/database/db.server";

export const IOIO_LOCATION_APPROVAL_POLICY = {
  STORAGE_ROOM: "STORAGE_ROOM",
  SOLDERING: "SOLDERING",
} as const;

export type IoioLocationApprovalPolicyKey =
  (typeof IOIO_LOCATION_APPROVAL_POLICY)[keyof typeof IOIO_LOCATION_APPROVAL_POLICY];

export type IoioLocationBorrowApproval = {
  policyKey: IoioLocationApprovalPolicyKey;
  reason: string;
};

export type IoioEffectiveAssetPolicy = {
  requiresBorrowApproval: boolean;
  requiresStaffPreparation: boolean;
  requiresReturnInspection: boolean;
  returnHandling: Asset["returnHandling"];
};

/**
 * Resolve all three restricted-location defaults and staff overrides from the
 * same per-asset state used by student booking, return handling, and Inventory.
 * Legacy enabled settings remain enabled; a persisted false override wins over
 * the location default.
 */
export function getEffectiveIoioAssetPolicy({
  asset,
  hasRestrictedLocationPolicy,
}: {
  asset: Pick<
    Asset,
    | "requiresBorrowApproval"
    | "requiresStaffPreparation"
    | "returnHandling"
    | "ioioBorrowApprovalOverride"
    | "ioioStaffPreparationOverride"
    | "ioioReturnInspectionOverride"
  >;
  hasRestrictedLocationPolicy: boolean;
}): IoioEffectiveAssetPolicy {
  const requiresBorrowApproval =
    asset.ioioBorrowApprovalOverride ??
    (asset.requiresBorrowApproval || hasRestrictedLocationPolicy);
  const requiresStaffPreparation =
    asset.ioioStaffPreparationOverride ??
    (asset.requiresStaffPreparation || hasRestrictedLocationPolicy);
  const requiresReturnInspection =
    asset.ioioReturnInspectionOverride ??
    (asset.returnHandling === "RETURN_TO_RETURN_ZONE" ||
      hasRestrictedLocationPolicy);

  return {
    requiresBorrowApproval,
    requiresStaffPreparation,
    requiresReturnInspection,
    returnHandling: requiresReturnInspection
      ? "RETURN_TO_RETURN_ZONE"
      : "RETURN_TO_STORAGE",
  };
}

type LocationPolicyRow = Pick<
  Location,
  "id" | "parentId" | "ioioBorrowApprovalPolicyKey"
>;

export type LocationPolicyReader = {
  location: {
    findMany(args: {
      where: { organizationId: string; id: { in: string[] } };
      select: {
        id: true;
        parentId: true;
        ioioBorrowApprovalPolicyKey: true;
      };
    }): Promise<LocationPolicyRow[]>;
  };
};

const POLICY_LABELS: Record<IoioLocationApprovalPolicyKey, string> = {
  STORAGE_ROOM: "Storage Room",
  SOLDERING: "Soldering",
};

/**
 * Resolve location policy from the assigned location up through its ancestors.
 * Location IDs are the persistent policy identity; the label is only used for
 * the explanation shown to students and staff.
 */
export async function getIoioLocationBorrowApprovalPolicies({
  organizationId,
  locationIds,
  client = db,
}: {
  organizationId: string;
  locationIds: string[];
  client?: LocationPolicyReader;
}): Promise<Map<string, IoioLocationBorrowApproval>> {
  const pending = [...new Set(locationIds.filter(Boolean))];
  const rowsById = new Map<string, LocationPolicyRow>();
  const result = new Map<string, IoioLocationBorrowApproval>();
  let frontier = pending;

  // The IOIO location picker caps the hierarchy depth. The bound also makes
  // malformed cycles fail closed without an unbounded query loop.
  for (let depth = 0; frontier.length && depth < 16; depth += 1) {
    const rows = await client.location.findMany({
      where: { organizationId, id: { in: frontier } },
      select: {
        id: true,
        parentId: true,
        ioioBorrowApprovalPolicyKey: true,
      },
    });
    const next = new Set<string>();
    for (const row of rows) {
      rowsById.set(row.id, row);
      if (row.parentId && !rowsById.has(row.parentId)) next.add(row.parentId);
    }
    frontier = [...next];
  }

  for (const locationId of pending) {
    let currentId: string | null = locationId;
    const visited = new Set<string>();
    while (currentId && !visited.has(currentId)) {
      visited.add(currentId);
      const location = rowsById.get(currentId);
      if (!location) break;
      const key = location.ioioBorrowApprovalPolicyKey;
      if (key === "STORAGE_ROOM" || key === "SOLDERING") {
        result.set(locationId, {
          policyKey: key,
          reason: `Staff approval required — ${POLICY_LABELS[key]} location policy.`,
        });
        break;
      }
      currentId = location.parentId;
    }
  }

  // Unresolved IDs intentionally have no policy. Queries are organization
  // scoped, so a foreign location can never confer a borrowing restriction.
  return result;
}
