import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ findMany: vi.fn() }));
// why: the test verifies the ancestor walk without connecting to a database.
vi.mock("~/database/db.server", () => ({
  db: { location: { findMany: mocks.findMany } },
}));

import {
  getEffectiveIoioAssetPolicy,
  getIoioLocationBorrowApprovalPolicies,
} from "./location-approval.server";

describe("IOIO location borrowing approval policy", () => {
  beforeEach(() => vi.clearAllMocks());

  it("uses restricted-location defaults for legacy false values and lets each saved override win", () => {
    const legacy = {
      requiresBorrowApproval: false,
      requiresStaffPreparation: false,
      returnHandling: "RETURN_TO_STORAGE" as const,
      ioioBorrowApprovalOverride: null,
      ioioStaffPreparationOverride: null,
      ioioReturnInspectionOverride: null,
    };

    expect(
      getEffectiveIoioAssetPolicy({
        asset: legacy,
        hasRestrictedLocationPolicy: true,
      })
    ).toMatchObject({
      requiresBorrowApproval: true,
      requiresStaffPreparation: true,
      requiresReturnInspection: true,
      returnHandling: "RETURN_TO_RETURN_ZONE",
    });
    expect(
      getEffectiveIoioAssetPolicy({
        asset: {
          ...legacy,
          ioioBorrowApprovalOverride: false,
          ioioStaffPreparationOverride: true,
          ioioReturnInspectionOverride: false,
        },
        hasRestrictedLocationPolicy: true,
      })
    ).toMatchObject({
      requiresBorrowApproval: false,
      requiresStaffPreparation: true,
      requiresReturnInspection: false,
      returnHandling: "RETURN_TO_STORAGE",
    });
  });

  it("preserves legacy enabled settings and leaves unrestricted equipment unchanged", () => {
    const result = getEffectiveIoioAssetPolicy({
      asset: {
        requiresBorrowApproval: true,
        requiresStaffPreparation: false,
        returnHandling: "RETURN_TO_RETURN_ZONE",
        ioioBorrowApprovalOverride: null,
        ioioStaffPreparationOverride: null,
        ioioReturnInspectionOverride: null,
      },
      hasRestrictedLocationPolicy: false,
    });

    expect(result).toMatchObject({
      requiresBorrowApproval: true,
      requiresStaffPreparation: false,
      requiresReturnInspection: true,
    });
  });

  it("inherits the stable root policy for nested storage locations", async () => {
    mocks.findMany
      .mockResolvedValueOnce([
        { id: "cabinet", parentId: "shelf", ioioBorrowApprovalPolicyKey: null },
      ])
      .mockResolvedValueOnce([
        { id: "shelf", parentId: "storage", ioioBorrowApprovalPolicyKey: null },
      ])
      .mockResolvedValueOnce([
        {
          id: "storage",
          parentId: null,
          ioioBorrowApprovalPolicyKey: "STORAGE_ROOM",
        },
      ]);

    const policy = await getIoioLocationBorrowApprovalPolicies({
      organizationId: "ioio-team",
      locationIds: ["cabinet"],
    });

    expect(policy.get("cabinet")).toEqual({
      policyKey: "STORAGE_ROOM",
      reason: "Staff approval required — Storage Room location policy.",
    });
    expect(mocks.findMany).toHaveBeenNthCalledWith(1, {
      where: { organizationId: "ioio-team", id: { in: ["cabinet"] } },
      select: {
        id: true,
        parentId: true,
        ioioBorrowApprovalPolicyKey: true,
      },
    });
  });

  it("resolves sibling policies independently and ignores unrelated locations", async () => {
    mocks.findMany
      .mockResolvedValueOnce([
        {
          id: "solder-drawer",
          parentId: "soldering",
          ioioBorrowApprovalPolicyKey: null,
        },
        {
          id: "open-shelf",
          parentId: "workshop",
          ioioBorrowApprovalPolicyKey: null,
        },
      ])
      .mockResolvedValueOnce([
        {
          id: "soldering",
          parentId: null,
          ioioBorrowApprovalPolicyKey: "SOLDERING",
        },
        { id: "workshop", parentId: null, ioioBorrowApprovalPolicyKey: null },
      ]);

    const policy = await getIoioLocationBorrowApprovalPolicies({
      organizationId: "ioio-team",
      locationIds: ["solder-drawer", "open-shelf"],
    });

    expect(policy.get("solder-drawer")).toEqual({
      policyKey: "SOLDERING",
      reason: "Staff approval required — Soldering location policy.",
    });
    expect(policy.has("open-shelf")).toBe(false);
  });

  it("does not inherit a policy from a location in another organization", async () => {
    mocks.findMany.mockResolvedValueOnce([]);

    const policy = await getIoioLocationBorrowApprovalPolicies({
      organizationId: "ioio-team",
      locationIds: ["foreign-location"],
    });

    expect(policy.size).toBe(0);
    expect(mocks.findMany).toHaveBeenCalledWith({
      where: {
        organizationId: "ioio-team",
        id: { in: ["foreign-location"] },
      },
      select: {
        id: true,
        parentId: true,
        ioioBorrowApprovalPolicyKey: true,
      },
    });
  });
});
