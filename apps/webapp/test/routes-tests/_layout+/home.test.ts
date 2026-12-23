import { createElement } from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRoutesStub } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createActionArgs, createLoaderArgs } from "@mocks/remix";

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  requirePermission: vi.fn(),
  requirePermissionInOrganization: vi.fn(),
  manageLabInventory: vi.fn(),
  getDashboardLabTasks: vi.fn(),
  getTAHours: vi.fn(),
  getPurchasing: vi.fn(),
  getStaffSystemStatus: vi.fn(),
  countPendingHandbookReviews: vi.fn(),
  applyStaffInventoryImport: vi.fn(),
  enqueueStaffInventoryImport: vi.fn(),
  skipStaffInventoryImportRow: vi.fn(),
  getStaffInventoryImportProposal: vi.fn(),
}));

// why: the loader's database reads are mocked so the fresh-organization case
// can be verified without needing a seeded database.
vi.mock("~/database/db.server", () => ({
  db: {
    user: { findUnique: mocks.findUnique },
  },
}));
// why: route error components import scanner animation code that touches
// canvas APIs unavailable in happy-dom at module initialization.
vi.mock("lottie-react", () => ({ default: () => null }));
// why: render the Home route's dashboard structure without mounting its independent dialogs and import workflow.
vi.mock("~/components/ioio-staff/dashboard-customizer", () => ({
  DashboardCustomizer: () => null,
}));
vi.mock("~/utils/roles.server", () => ({
  requirePermission: mocks.requirePermission,
  requirePermissionInOrganization: mocks.requirePermissionInOrganization,
}));
vi.mock("~/modules/ioio-staff/lab-tasks.server", () => ({
  getDashboardLabTasks: mocks.getDashboardLabTasks,
}));
vi.mock("~/modules/ioio-staff/ta-hours.server", () => ({
  getTAHoursDashboardSummary: mocks.getTAHours,
}));
vi.mock("~/modules/ioio-staff/purchasing.server", () => ({
  getPurchasingDashboardSummary: mocks.getPurchasing,
}));
// why: dashboard status probes use server health/storage resources that this
// route payload test should not touch.
vi.mock("~/modules/ioio-staff/system-status.server", () => ({
  getStaffSystemStatus: mocks.getStaffSystemStatus,
}));
// why: the Home route delegates import execution to the same import engine as
// /staff/import; isolate route payload wiring from the database-backed engine.
vi.mock("~/modules/ioio-staff/inventory-import.server", () => ({
  applyStaffInventoryImport: mocks.applyStaffInventoryImport,
  skipStaffInventoryImportRow: mocks.skipStaffInventoryImportRow,
  cancelStaffInventoryImport: vi.fn(),
  getStaffInventoryImportProposal: mocks.getStaffInventoryImportProposal,
}));
// why: the route test verifies legacy upload dispatch without persisting PDFs or starting background inference.
vi.mock("~/modules/ioio-staff/inventory-import-jobs.server", () => ({
  enqueueStaffInventoryImport: mocks.enqueueStaffInventoryImport,
}));

// why: the dashboard loader delegates the canonical database count to Handbook;
// isolate route authorization and fresh-load wiring from a live database.
vi.mock("~/modules/ioio-handbook/service.server", () => ({
  countPendingHandbookReviews: mocks.countPendingHandbookReviews,
}));

// why: exercise the dashboard write gate without executing inventory database writes.
vi.mock("~/modules/ioio-staff/lab-inventory.server", () => ({
  manageLabInventory: mocks.manageLabInventory,
}));

import HomePage, { action, loader } from "~/routes/_layout+/home";
import PurchasingPage from "~/routes/_layout+/purchasing";
import { ShelfError } from "~/utils/error";

describe("IOIO staff dashboard loader", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requirePermission.mockResolvedValue({
      organizationId: "org-1",
      role: "OWNER",
      currentOrganization: { type: "TEAM" },
    });
    mocks.getDashboardLabTasks.mockResolvedValue({ openCount: 0, tasks: [] });
    mocks.getTAHours.mockResolvedValue({
      academicYear: "2026-2027",
      totalHoursBudget: 0,
      allocatedHours: 0,
      workedHours: 0,
      unallocatedHours: 0,
      scheduledHours: 0,
      scheduledThisWeek: 0,
      awaitingConfirmationCount: 0,
      personalAllocatedHours: 0,
      personalWorkedHours: 0,
      personalHoursBalance: 0,
      personalRecentShift: null,
    });
    mocks.getPurchasing.mockResolvedValue({
      academicYear: "2026-2027",
      currency: "SEK",
      amount: "0",
      spent: "0",
      reserved: "0",
      available: "0",
      openRequests: 0,
    });
    mocks.getStaffSystemStatus.mockResolvedValue({
      server: "online",
      storagePercentUsed: 63,
      claude: "unavailable",
    });
    mocks.findUnique.mockResolvedValue({ staffDashboardPreferences: null });
    mocks.countPendingHandbookReviews.mockResolvedValue(0);
  });

  describe("reported inventory actions", () => {
    function submit({ confirm = true, role = "OWNER" } = {}) {
      mocks.requirePermission.mockResolvedValue({
        organizationId: "org-1",
        role,
        currentOrganization: { type: "TEAM" },
        userOrganizations: [
          {
            organizationId: "org-1",
            roles: [role],
            organization: { type: "TEAM" },
          },
        ],
      });
      const form = new FormData();
      form.set("intent", "manage-lab-inventory");
      form.set("inventoryAction", "delete");
      if (confirm) form.set("confirmed", "yes");
      form.append("target", "sreport-1");
      form.append("target", "preport-2");
      return action(
        createActionArgs({
          context: { getSession: () => ({ userId: "staff-1" }) } as never,
          request: new Request("http://localhost/home", {
            method: "POST",
            body: form,
          }),
        })
      );
    }

    it("requires explicit confirmation for permanent deletion", async () => {
      await expect(submit({ confirm: false })).resolves.toMatchObject({
        init: { status: 400 },
      });
      expect(mocks.manageLabInventory).not.toHaveBeenCalled();
    });

    it("rejects non-staff requests before reaching inventory", async () => {
      await expect(submit({ role: "SELF_SERVICE" })).resolves.toMatchObject({
        init: { status: 403 },
      });
      expect(mocks.manageLabInventory).not.toHaveBeenCalled();
    });

    it("stops staff without the asset permission before any mutation", async () => {
      mocks.requirePermissionInOrganization.mockRejectedValueOnce(
        new ShelfError({
          cause: null,
          message: "Asset access denied",
          label: "Permission",
          status: 403,
          shouldBeCaptured: false,
        })
      );
      await expect(submit()).resolves.toMatchObject({ init: { status: 403 } });
      expect(mocks.manageLabInventory).not.toHaveBeenCalled();
    });

    it("checks asset deletion permission and passes only the confirmed report targets", async () => {
      mocks.manageLabInventory.mockResolvedValue({ count: 2 });
      await expect(submit()).resolves.toMatchObject({
        kind: "lab-inventory-updated",
        count: 2,
      });
      expect(mocks.requirePermissionInOrganization).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId: "org-1",
          entity: "asset",
          action: "delete",
        })
      );
      expect(mocks.manageLabInventory).toHaveBeenCalledWith({
        organizationId: "org-1",
        staffUserId: "staff-1",
        action: "delete",
        targets: [
          { reportId: "report-1", pooled: false },
          { reportId: "report-2", pooled: true },
        ],
      });
    });
  });

  it.each([1, 2, 20])(
    "queues a %s-item dashboard upload without waiting for inference",
    async (count) => {
      mocks.enqueueStaffInventoryImport.mockResolvedValue({
        operationId: "analysis-job",
      });
      const form = new FormData();
      form.set("intent", "analyze-file");
      form.set(
        "file",
        new File(["%PDF-1.4"], "inventory.pdf", { type: "application/pdf" })
      );
      const response = await action(
        createActionArgs({
          request: new Request("http://localhost/home", {
            method: "POST",
            body: form,
          }),
        })
      );
      expect(response).toMatchObject({
        kind: "import-job-queued",
        operationId: "analysis-job",
      });
      expect(mocks.applyStaffInventoryImport).not.toHaveBeenCalled();
    }
  );

  it("routes draft removal separately from inventory Apply", async () => {
    mocks.skipStaffInventoryImportRow.mockResolvedValue({
      operationId: "operation-1",
      rowNumber: 45,
    });
    mocks.getStaffInventoryImportProposal.mockResolvedValue({
      operationId: "operation-1",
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
      proposal: { ignoredRowNumbers: [45], reviewClosed: true },
    });
  });

  it("loads a fresh organization with empty operational data", async () => {
    const result = (await loader(
      createLoaderArgs({
        context: { getSession: () => ({ userId: "user-1" }) } as never,
        request: new Request("http://localhost/home"),
      })
    )) as unknown as {
      isStaff: boolean;
      labTasks: { openCount: number; tasks: unknown[] };
      purchasing: { amount: string; spent: string; openRequests: number };
      taHours: {
        totalHoursBudget: number;
        personalAllocatedHours: number;
        awaitingConfirmationCount: number;
      };
      dashboardPreferences: { hidden: string[] };
      systemStatus: {
        server: string;
        storagePercentUsed: number;
        claude: string;
      };
    };

    expect(result.isStaff).toBe(true);
    expect(result.labTasks).toEqual({ openCount: 0, tasks: [] });
    expect(result.purchasing).toMatchObject({
      amount: "0",
      spent: "0",
      openRequests: 0,
    });
    expect(result.taHours).toMatchObject({
      totalHoursBudget: 0,
      personalAllocatedHours: 0,
      awaitingConfirmationCount: 0,
    });
    expect(result.dashboardPreferences.hidden).toEqual([]);
    expect(result.systemStatus).toEqual({
      server: "online",
      storagePercentUsed: 63,
      claude: "unavailable",
    });
  });

  it("does not load staff system status for students", async () => {
    mocks.requirePermission.mockResolvedValue({
      organizationId: "org-1",
      role: "USER",
    });

    const result = (await loader(
      createLoaderArgs({
        context: { getSession: () => ({ userId: "student-1" }) } as never,
        request: new Request("http://localhost/home"),
      })
    )) as unknown as {
      isStaff: boolean;
      systemStatus: unknown;
      pendingHandbookReviews: unknown;
    };

    expect(result.isStaff).toBe(false);
    expect(result.pendingHandbookReviews).toBeNull();
    expect(mocks.countPendingHandbookReviews).not.toHaveBeenCalled();
    expect(result.systemStatus).toBeNull();
    expect(mocks.getStaffSystemStatus).not.toHaveBeenCalled();
  });

  it("reloads the canonical pending count each time staff opens the dashboard", async () => {
    mocks.countPendingHandbookReviews
      .mockResolvedValueOnce(3)
      .mockResolvedValueOnce(0);
    const args = () =>
      createLoaderArgs({
        context: { getSession: () => ({ userId: "staff-1" }) } as never,
        request: new Request("http://localhost/home"),
      });
    expect(await loader(args())).toMatchObject({ pendingHandbookReviews: 3 });
    expect(await loader(args())).toMatchObject({ pendingHandbookReviews: 0 });
    expect(mocks.countPendingHandbookReviews).toHaveBeenCalledWith("org-1");
    expect(mocks.countPendingHandbookReviews).toHaveBeenCalledTimes(2);
  });

  it("omits the Handbook review count in a personal workspace", async () => {
    mocks.requirePermission.mockResolvedValue({
      organizationId: "personal-1",
      role: "OWNER",
      currentOrganization: { type: "PERSONAL" },
    });

    await expect(
      loader(
        createLoaderArgs({
          context: { getSession: () => ({ userId: "staff-1" }) } as never,
          request: new Request("http://localhost/home"),
        })
      )
    ).resolves.toMatchObject({ isStaff: true, pendingHandbookReviews: null });
    expect(mocks.countPendingHandbookReviews).not.toHaveBeenCalled();
  });

  it("returns readiness issues from the legacy Home import handler", async () => {
    mocks.applyStaffInventoryImport.mockResolvedValue({
      status: "NEEDS_REVIEW",
      operationId: "operation-1",
      readyCount: 0,
      blockedCount: 1,
      blockedRows: [
        {
          rowNumber: 2,
          title: "Arduino Nano",
          issues: [
            {
              code: "MISSING_CATEGORY",
              message:
                "Arduino Nano needs a category before it can be imported.",
            },
          ],
        },
      ],
    });
    const form = new FormData();
    form.set("intent", "apply-import");
    form.set("operationId", "operation-1");
    form.set("proposalHash", "hash");
    form.set("reviewDecisions", "[]");
    const result = await action(
      createActionArgs({
        request: new Request("http://localhost/home", {
          method: "POST",
          body: form,
        }),
        context: { getSession: () => ({ userId: "staff-1" }) } as never,
      })
    );
    expect(result).toMatchObject({
      kind: "import-review-blocked",
      blockedRows: [{ rowNumber: 2, issues: [{ code: "MISSING_CATEGORY" }] }],
    });
  });

  it("routes the Home Apply form to the shared import engine", async () => {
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
      appliedRowNumbers: [1],
    });
    const form = new FormData();
    form.set("intent", "apply-import");
    form.set("operationId", "operation-1");
    form.set("proposalHash", "reviewed-hash");
    form.set("reviewDecisions", JSON.stringify([{ rowNumber: 1 }]));
    const request = new Request("http://localhost/home", {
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
        reviewDecisions: expect.any(String),
      })
    );
    expect(result).toMatchObject({
      error: null,
      kind: "import-complete",
      proposal: { appliedRowNumbers: [1] },
      result: resultData,
    });
  });
});

describe("IOIO staff dashboard inventory shortcuts", () => {
  it("shows compact Import and Organize cards without the old explanation", async () => {
    const Stub = createRoutesStub([
      {
        path: "/home",
        Component: HomePage,
        HydrateFallback: () => createElement("div", null, "Loading dashboard"),
        loader: () => ({
          isStaff: true,
          dashboardPreferences: { order: ["inventory_import"], hidden: [] },
          labTasks: null,
          purchasing: null,
          taHours: null,
        }),
      },
    ]);

    render(createElement(Stub, { initialEntries: ["/home"] }));

    expect(
      await screen.findByRole("heading", { name: "Import", level: 2 })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Import inventory" })
    ).toHaveAttribute("href", "/staff/import");
    expect(
      screen.getByRole("heading", { name: "Organize", level: 2 })
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Organize" })).toHaveAttribute(
      "href",
      "/staff/organize"
    );
    expect(screen.queryByText("Inventory tools")).not.toBeInTheDocument();
    expect(screen.queryByText("How the AI works")).not.toBeInTheDocument();
    expect(screen.queryByText("Works best for")).not.toBeInTheDocument();
  });
});

describe("staff dashboard Lab status hierarchy", () => {
  function renderDashboard(
    isStaff: boolean,
    pendingHandbookReviews: number | null = 0
  ) {
    const Stub = createRoutesStub([
      {
        id: "routes/_layout+/_layout",
        path: "/",
        loader: () => ({
          labStatus: {
            totalIssues: 0,
            severity: "healthy",
            overdueLoans: 0,
            unresolvedReports: 0,
            generalReports: 0,
            incompleteKits: 0,
            importWarnings: 0,
            pendingReservationRequests: 0,
            pendingBorrowingApprovals: 0,
            returnChecks: 0,
            returnedWithIssues: 0,
            preparationTasks: 0,
            cancelledPickups: 0,
            readyForPickup: 0,
            annualAccessApprovals: 0,
            issues: [],
          },
        }),
        children: [
          {
            // Resource boundary: the real endpoint's authorization and filesystem
            // behavior are covered in api+/backups.test.ts.
            path: "api/backups",
            loader: () => ({
              backup: {
                available: true,
                automatic: "unconfirmed",
                retention: 7,
                running: false,
                status: "never",
                last: null,
                recent: [],
                metadataWarning: false,
              },
            }),
          },
          {
            path: "home",
            Component: HomePage,
            loader: () => ({
              isStaff,
              pendingHandbookReviews,
              dashboardPreferences: { order: ["operations"], hidden: [] },
              labTasks: null,
              purchasing: null,
              taHours: null,
              systemStatus: isStaff
                ? {
                    server: "online",
                    storagePercentUsed: 63,
                    claude: "unavailable",
                  }
                : null,
            }),
          },
        ],
      },
    ]);
    return render(createElement(Stub, { initialEntries: ["/home"] }));
  }

  it("keeps System status above Lab status and places reviews only in its operational grid", async () => {
    renderDashboard(true, 3);
    const lab = await screen.findByRole("region", { name: "Lab status" });
    const status = screen.getByRole("region", { name: "System status" });
    expect(
      within(status).getByRole("button", { name: /Backup/ })
    ).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Backup" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Back up now" })).toBeNull();
    expect(status).toHaveTextContent(/Server\s*Online/u);
    expect(status).toHaveTextContent(/Storage\s*63% used/u);
    expect(status).toHaveTextContent(/Claude\s*Unavailable/u);
    expect(within(status).queryByText("Handbook reviews")).toBeNull();
    expect(status.querySelectorAll("a, button")).toHaveLength(1);
    expect(
      status.compareDocumentPosition(lab) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(lab.contains(status)).toBe(false);
    expect(
      within(lab).getByRole("link", { name: /Handbook reviews/ })
    ).toHaveTextContent("3");
    expect(
      screen.getAllByRole("link", { name: /Handbook reviews/ })
    ).toHaveLength(1);
    expect(screen.getAllByRole("region", { name: "Lab status" })).toHaveLength(
      1
    );
    expect(
      screen.getAllByRole("region", { name: "System status" })
    ).toHaveLength(1);
    expect(
      screen.queryByRole("region", { name: "Handbook reviews" })
    ).toBeNull();
    expect(
      screen.queryByRole("link", { name: "Review submissions" })
    ).toBeNull();
  });

  it.each([0, 3])(
    "links the compact %s pending item to the canonical queue",
    async (count) => {
      renderDashboard(true, count);
      const lab = await screen.findByRole("region", { name: "Lab status" });
      const reviews = within(lab).getByRole("link", {
        name: /Handbook reviews/,
      });
      expect(reviews).toHaveTextContent(String(count));
      expect(reviews).toHaveAttribute("href", "/handbook/review");
      expect(screen.queryByText("No submissions waiting")).toBeNull();
    }
  );

  it("does not show the staff status area or review count to students", async () => {
    renderDashboard(false, 3);
    expect(screen.queryByRole("region", { name: "Backup" })).toBeNull();
    await screen.findByRole("heading", { name: "Staff Dashboard" });
    expect(screen.queryByRole("region", { name: "Lab status" })).toBeNull();
    expect(screen.queryByRole("region", { name: "System status" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Backup/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /Handbook reviews/ })).toBeNull();
  });

  it("only offers the Handbook review link when the queue is accessible", async () => {
    renderDashboard(true, null);
    const lab = await screen.findByRole("region", { name: "Lab status" });
    expect(
      within(lab).queryByRole("link", { name: /Handbook reviews/ })
    ).toBeNull();
    expect(
      within(lab).getByRole("link", { name: "View all" })
    ).toBeInTheDocument();
  });
});

describe("staff Purchasing summary", () => {
  it.each([false, true])(
    "keeps dashboard and expanded totals and Purchasing controls in sync (populated: %s)",
    async (populated) => {
      const academicYear = "2026-2027";
      const totals = populated
        ? {
            amount: "500.5",
            spent: "120.25",
            reserved: "80",
            available: "300.25",
          }
        : { amount: "0", spent: "0", reserved: "0", available: "0" };
      const requests = populated
        ? [
            {
              id: "request-1",
              title: "Replacement probe",
              quantity: 1,
              priority: "HIGH",
              status: "RESERVED",
              estimatedCost: "80",
            },
          ]
        : [];
      const budget = {
        ...totals,
        id: "budget-1",
        academicYear,
        currency: "SEK",
      };

      const Stub = createRoutesStub([
        {
          path: "/home",
          Component: HomePage,
          HydrateFallback: () =>
            createElement("div", null, "Loading dashboard"),
          loader: () => ({
            isStaff: true,
            dashboardPreferences: { order: ["purchasing"], hidden: [] },
            labTasks: null,
            purchasing: { ...budget, openRequests: requests.length },
            taHours: null,
          }),
        },
        {
          path: "/purchasing",
          Component: PurchasingPage,
          loader: () => ({
            budget,
            requests,
            purchases: [],
            adjustments: [],
            assets: [],
            years: [academicYear],
          }),
        },
      ]);
      render(createElement(Stub, { initialEntries: ["/home"] }));

      const verifyTotals = (region: HTMLElement) => {
        const labels = [
          "Annual budget",
          "Spent",
          "Reserved",
          "Available",
          "Open requests",
        ];
        const values = populated
          ? ["500,50 SEK", "120,25 SEK", "80 SEK", "300,25 SEK", "1"]
          : ["0 SEK", "0 SEK", "0 SEK", "0 SEK", "0"];

        labels.forEach((label, index) => {
          expect(
            within(region).getByText(label).nextElementSibling
          ).toHaveTextContent(values[index]!);
        });
      };

      verifyTotals(await screen.findByRole("region", { name: "Purchasing" }));
      const openPurchasing = screen.getByRole("link", {
        name: "Open purchasing",
      });
      expect(openPurchasing).toHaveAttribute(
        "href",
        `/purchasing?year=${academicYear}`
      );
      await userEvent.click(openPurchasing);
      verifyTotals(
        await screen.findByRole(
          "region",
          { name: `Budget ${academicYear}` },
          { timeout: 5000 }
        )
      );
      expect(
        screen.getByRole("button", {
          name: populated ? "Edit budget" : "Set annual budget",
        })
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Add planned purchase" })
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Add future year" })
      ).toBeInTheDocument();
      if (populated) {
        expect(screen.getByText("Replacement probe")).toBeInTheDocument();
      } else {
        expect(screen.getByText("No purchases yet.")).toBeInTheDocument();
      }
    },
    15_000
  );
});
