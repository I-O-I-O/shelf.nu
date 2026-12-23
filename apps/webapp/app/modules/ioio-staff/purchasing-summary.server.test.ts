import { Prisma } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import {
  getPurchasingDashboardSummary,
  getPurchasingPageData,
} from "./purchasing.server";

const queries = vi.hoisted(() => ({
  findBudget: vi.fn(),
  upsertBudget: vi.fn(),
  sumPurchases: vi.fn(),
  sumReserved: vi.fn(),
  countRequests: vi.fn(),
  listRequests: vi.fn(),
  listRecords: vi.fn().mockResolvedValue([]),
}));

// why: exercise the real summary calculations and both query paths with
// controlled database rows without creating or changing a budget.
vi.mock("~/database/db.server", () => ({
  db: {
    annualBudget: {
      findUnique: queries.findBudget,
      upsert: queries.upsertBudget,
      findMany: queries.listRecords,
    },
    purchase: {
      aggregate: queries.sumPurchases,
      findMany: queries.listRecords,
    },
    purchaseRequest: {
      aggregate: queries.sumReserved,
      count: queries.countRequests,
      findMany: queries.listRequests,
    },
    purchaseBudgetAdjustment: { findMany: queries.listRecords },
    ioioArchivedItem: { findMany: queries.listRecords },
    asset: { findMany: queries.listRecords },
  },
}));

describe("Purchasing budget summaries", () => {
  it.each([false, true])(
    "agrees with the Purchasing page for the same year (populated: %s)",
    async (populated) => {
      vi.clearAllMocks();
      const organizationId = "team-1";
      const academicYear = "2026-2027";
      const accountingResetAt = populated ? new Date("2026-10-01") : null;
      const budget = {
        id: "budget-1",
        academicYear,
        amount: new Prisma.Decimal(populated ? "500.50" : "0"),
        currency: "SEK",
        accountingResetAt,
      };
      queries.findBudget.mockResolvedValue(populated ? budget : null);
      queries.upsertBudget.mockResolvedValue(budget);
      queries.sumPurchases.mockResolvedValue({
        _sum: { actualTotal: populated ? new Prisma.Decimal("120.25") : null },
      });
      queries.sumReserved.mockResolvedValue({
        _sum: { estimatedCost: populated ? new Prisma.Decimal(80) : null },
      });
      queries.countRequests.mockResolvedValue(populated ? 2 : 0);
      queries.listRequests.mockResolvedValue(
        populated
          ? ["PLANNED", "RESERVED"].map((status) => ({
              id: status,
              status,
              priority: "HIGH",
              createdAt: new Date("2026-11-01"),
              estimatedCost: null,
            }))
          : []
      );

      const dashboard = await getPurchasingDashboardSummary(
        organizationId,
        academicYear
      );
      const page = await getPurchasingPageData({
        organizationId,
        academicYear,
      });
      const { id, ...budgetSummary } = page.budget;
      expect(id).toBe(budget.id);
      expect(dashboard).toEqual({
        ...budgetSummary,
        openRequests: page.requests.length,
      });
      expect(dashboard.available).toBe(populated ? "300.25" : "0");
      if (populated) {
        expect(queries.countRequests.mock.calls[0]?.[0].where).toEqual({
          organizationId,
          budgetId: budget.id,
          status: { in: ["PLANNED", "RESERVED"] },
        });
        expect(queries.listRequests.mock.calls[0]?.[0].where).toEqual(
          queries.countRequests.mock.calls[0]?.[0].where
        );
        expect(queries.sumPurchases).toHaveBeenCalledTimes(2);
        for (const [query] of queries.sumPurchases.mock.calls) {
          expect(query.where).toEqual({
            organizationId,
            budgetId: budget.id,
            createdAt: { gte: accountingResetAt },
          });
        }
      }
    }
  );
});
