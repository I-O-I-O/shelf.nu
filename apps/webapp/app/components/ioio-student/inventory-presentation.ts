import { buildInventoryDisplayRows } from "~/modules/asset/inventory-grouping";
import {
  getPhysicalUnitNumberFromTitle,
  normalizePhysicalUnitNumber,
} from "~/modules/asset/physical-unit";
import { getIoioPinnedProductOrder } from "~/modules/ioio-student/catalogue-order.shared";
import type {
  StudentAsset,
  StudentLocation,
} from "~/modules/ioio-student/service.server";
import { formatStudentAssetLocation } from "~/modules/location/compact-location";
import { isIoioOperationalRoot } from "~/modules/location/ioio-hierarchy";

export type StudentInventoryItem = StudentAsset & {
  sourceAssetIds: string[];
};

/** Pinned IOIO kits lead, then staff-ranked products, then the remaining
 * catalogue alphabetically. Call only when no explicit search is active. */
export function sortStudentInventoryByRecommendation(
  items: StudentInventoryItem[]
) {
  const defaultPriority = (item: StudentInventoryItem) => {
    const text = `${item.title} ${
      item.assetModel?.name ?? ""
    }`.toLocaleLowerCase();
    if (
      /\b(raspberry\s*pi|arduino|esp32|esp8266|microcontroller|development board|devkit)\b/u.test(
        text
      )
    )
      return 0;
    if (
      /\b(robot|robotics|prototyping|breadboard|grove kit|maker kit)\b/u.test(
        text
      )
    )
      return 1;
    if (
      /\b(sensor|measurement|multimeter|oscilloscope|voltmeter|ammeter|logic analyzer|power supply)\b/u.test(
        text
      )
    )
      return 2;
    if (
      /\b(electronics? tool|soldering|development tool|programmer)\b/u.test(
        text
      )
    )
      return 3;
    if (
      /\b(batter(?:y|ies)|cable|wire|resistor|capacitor|connector|jumper|led|component)\b/u.test(
        text
      )
    )
      return 5;
    return 4;
  };
  return [...items].sort((left, right) => {
    const leftPinned = getIoioPinnedProductOrder(
      left.assetModel?.importIdentityKey
    );
    const rightPinned = getIoioPinnedProductOrder(
      right.assetModel?.importIdentityKey
    );
    return (
      (leftPinned ?? Number.MAX_SAFE_INTEGER) -
        (rightPinned ?? Number.MAX_SAFE_INTEGER) ||
      (left.assetModel?.ioioFeaturedOrder ?? Number.MAX_SAFE_INTEGER) -
        (right.assetModel?.ioioFeaturedOrder ?? Number.MAX_SAFE_INTEGER) ||
      defaultPriority(left) - defaultPriority(right) ||
      left.title.localeCompare(right.title) ||
      left.id.localeCompare(right.id)
    );
  });
}

export type StudentLabAreaFilter = {
  key: string;
  label: string;
  code: string | null;
  locationId: string | null;
};

/** Whether the user explicitly asked to see physical-unit-level results. */
export function asksForPhysicalUnits(question: string) {
  return (
    /#\s*\d+/u.test(question) ||
    /\b(?:each|every|individually|unit numbers?)\b/i.test(question) ||
    /\b(?:show|list|display)\b[^?]*\b(?:physical\s+)?units?\b/i.test(
      question
    ) ||
    /\bwhich\b[^?]*\bunits?\b/i.test(question)
  );
}

/** Conversational inventory answers should not automatically become result cards. */
export function requestsStudentAssistantAssetCards(question: string) {
  return (
    asksForPhysicalUnits(question) ||
    /\b(?:recommend|suggest|what\s+(?:should|could)\s+i\s+use)\b/i.test(
      question
    ) ||
    /\b(?:show me|list|browse|find|locate)\b/i.test(question) ||
    /\bwhich\b[^?]*\b(?:items?|assets?|products?|kits?|units?)\b/i.test(
      question
    ) ||
    (/\b(?:what\s+(?:kind|type|sort)|how\s+many|do\s+(?:we|you)\s+have|where\s+(?:is|are)|is\s+there|are\s+there)\b/i.test(
      question
    ) &&
      /\b(?:kit|kits|item|items|asset|assets|product|products|equipment)\b/i.test(
        question
      ))
  );
}

export function getStudentLabAreaFilters(
  locations: StudentLocation[]
): StudentLabAreaFilter[] {
  // Location has no persisted type column. In Shelf's IOIO hierarchy, root
  // records are Rooms; Sections, Shelves, and Containers are descendants.
  // Keep service zones out of student choices using the shared hierarchy rule.
  const rooms = locations.filter(
    (location) =>
      location.parentId === null &&
      !isIoioOperationalRoot({
        id: location.id,
        name: location.name,
        parentId: location.parentId,
      })
  );

  return [
    { key: "all", label: "All areas", code: null, locationId: null },
    ...rooms.map((location) => ({
      key: location.id,
      label: location.name,
      code: null,
      locationId: location.id,
    })),
  ];
}

/** Return the current parent-to-child location path for an inventory filter. */
export function getStudentLocationPath(
  locationId: string,
  locations: StudentLocation[],
  parentPath: string[] = []
): string[] | null {
  for (const location of locations) {
    const path = [...parentPath, location.name];
    if (location.id === locationId) return path;
    const childPath = getStudentLocationPath(
      locationId,
      location.children,
      path
    );
    if (childPath) return childPath;
  }
  return null;
}

/** Resolve an assigned location through Shelf's room hierarchy for student UI. */
export function getStudentAssetLocationDisplay(
  location: Pick<StudentAsset["locations"][number], "id" | "name">,
  locations: StudentLocation[]
) {
  const path = getStudentLocationPath(location.id, locations) ?? [
    location.name,
  ];
  return formatStudentAssetLocation(path) ?? location.name;
}

/**
 * Resolve a hierarchy path to its room-level Student browse filter. Visible
 * choices stay at the room level while the server query includes descendants.
 */
export function getStudentBrowseLocationIdForPath(
  pathIds: string[],
  locations: StudentLocation[]
) {
  const browseableLocationIds = new Set(
    getStudentLabAreaFilters(locations)
      .map((area) => area.locationId)
      .filter((locationId): locationId is string => Boolean(locationId))
  );
  return (
    [...pathIds]
      .reverse()
      .find((locationId) => browseableLocationIds.has(locationId)) ?? null
  );
}

/**
 * Applies the same deterministic canonical grouping as Staff Inventory.
 * AssetModel-linked individual units are presented as one product with
 * availability summed from those physical records. Same-name imported or
 * duplicate records without a shared AssetModel select one canonical record
 * and do not have their quantities combined.
 */
export function groupStudentAssets(
  assets: StudentAsset[]
): StudentInventoryItem[] {
  const assetsById = new Map(assets.map((asset) => [asset.id, asset]));
  const candidates = assets.map((asset) => ({
    ...asset,
    // Preserve the stable logical-product key when a legacy row has no
    // hydrated model object. Display fields remain organization-scoped by the
    // server service.
    assetModelId: asset.assetModelId ?? asset.assetModel?.id ?? null,
    assetLocations: asset.locations,
  }));

  return buildInventoryDisplayRows(candidates).map((row) => {
    const canonical = assetsById.get(row.id)!;
    const physicalUnits = row.isExpandable
      ? row.members.flatMap((member) => {
          const asset = assetsById.get(member.id);
          return asset ? [asset] : [];
        })
      : [canonical];
    // Booking checks every stock row matched by an AssetModel request. Keep
    // the student detail indicator aligned with that effective model-level
    // decision, even when the catalogue presents only a canonical row.
    const approvalRequired = row.members.some(
      (member) => assetsById.get(member.id)?.requiresBorrowApproval === true
    );
    const isModelLinkedIndividual =
      canonical.type === "INDIVIDUAL" &&
      Boolean(canonical.assetModelId ?? canonical.assetModel?.id);
    const modelHasImage = Boolean(canonical.assetModel?.image);
    const representativeWithImage = [...physicalUnits]
      .filter((asset) => Boolean(asset.mainImage || asset.kitImage))
      .sort((left, right) => {
        const leftUnit = getPhysicalUnitNumberFromTitle(left.title) ?? "~~~~";
        const rightUnit = getPhysicalUnitNumberFromTitle(right.title) ?? "~~~~";
        return (
          leftUnit.localeCompare(rightUnit) || left.id.localeCompare(right.id)
        );
      })[0];
    // Prefer the shared product cover on a grouped card over a unit-specific
    // photo. If no product/canonical image exists, choose the first numbered
    // unit with either an asset or native Kit image as a stable fallback.
    const representativeImage =
      !modelHasImage && !canonical.mainImage && !canonical.kitImage
        ? representativeWithImage
        : null;
    const totalQuantity = row.isExpandable
      ? physicalUnits.reduce(
          (total, asset) =>
            total +
            (asset.type === "QUANTITY_TRACKED" ? asset.quantity ?? 0 : 1),
          0
        )
      : isModelLinkedIndividual
      ? 1
      : canonical.quantity;
    const locations = new Map<string, StudentAsset["locations"][number]>();
    const kits = new Map<string, StudentAsset["kits"][number]>();
    const qrIds = new Set<string>();

    for (const asset of physicalUnits) {
      for (const location of asset.locations) {
        const previous = locations.get(location.id);
        locations.set(location.id, {
          ...location,
          quantity: (previous?.quantity ?? 0) + location.quantity,
        });
      }
      for (const kit of asset.kits) {
        const previous = kits.get(kit.id);
        kits.set(kit.id, {
          ...kit,
          quantity: (previous?.quantity ?? 0) + kit.quantity,
        });
      }
      for (const qrId of asset.qrIds) qrIds.add(qrId);
    }

    return {
      ...canonical,
      title: isModelLinkedIndividual
        ? canonical.assetModel?.name ?? row.logicalTitle
        : row.logicalTitle,
      ...(modelHasImage
        ? {
            mainImage: null,
            thumbnailImage: null,
            mainImageExpiration: null,
          }
        : {}),
      ...(representativeImage
        ? {
            mainImage: representativeImage.mainImage,
            mainImageExpiration: representativeImage.mainImageExpiration,
            thumbnailImage: representativeImage.thumbnailImage,
            kitImage: representativeImage.kitImage,
          }
        : {}),
      quantity: totalQuantity,
      availableQuantity: row.isExpandable
        ? physicalUnits.reduce(
            (total, asset) =>
              total +
              (asset.availableToBook ? asset.availableQuantity ?? 0 : 0),
            0
          )
        : canonical.availableQuantity,
      availableToBook: row.isExpandable
        ? physicalUnits.some((asset) => asset.availableToBook)
        : canonical.availableToBook,
      requiresBorrowApproval: approvalRequired,
      borrowApprovalReason:
        physicalUnits.find((asset) => asset.borrowApprovalReason)
          ?.borrowApprovalReason ?? canonical.borrowApprovalReason,
      locations: [...locations.values()],
      kits: [...kits.values()],
      qrIds: [...qrIds],
      sourceAssetIds: row.members.map((member) => member.id),
    };
  });
}

/**
 * Select intentional UI results separately from inventory records used as
 * private grounding context. Default to no cards for normal questions; when a
 * product-level result is requested, use Shelf's canonical logical grouping.
 */
export function selectStudentAssistantDisplayAssets(
  question: string,
  assets: StudentAsset[]
): StudentAsset[] {
  if (!requestsStudentAssistantAssetCards(question)) return [];
  if (asksForPhysicalUnits(question)) {
    const requestedUnitNumber = question.match(/#\s*(\d+)/u)?.[1];
    if (!requestedUnitNumber) return assets;

    const normalizedUnitNumber =
      normalizePhysicalUnitNumber(requestedUnitNumber);
    return normalizedUnitNumber
      ? assets.filter(
          (asset) =>
            getPhysicalUnitNumberFromTitle(asset.title) === normalizedUnitNumber
        )
      : [];
  }
  return groupStudentAssets(assets);
}

export function filterStudentInventory(
  assets: StudentInventoryItem[],
  filters: {
    categoryId?: string | null;
    itemType?: string | null;
  }
) {
  return assets.filter((asset) => {
    if (filters.categoryId && asset.category?.id !== filters.categoryId) {
      return false;
    }
    if (filters.itemType === "quantity" && asset.type !== "QUANTITY_TRACKED") {
      return false;
    }
    if (
      filters.itemType === "individual" &&
      asset.type === "QUANTITY_TRACKED"
    ) {
      return false;
    }
    return true;
  });
}
