import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it, vi } from "vitest";
import type { StaffImportProposal } from "~/modules/ioio-staff/inventory-import.server";
import { StaffImportPanel } from "./staff-import-panel";

function renderPanel(
  rowOverrides: Record<string, unknown>,
  canCreateCategory = true,
  proposalOverrides: Partial<StaffImportProposal> = {},
  action?: (args: { request: Request }) => Promise<unknown>,
  startEmpty = false,
  savedDrafts: Array<{
    operationId: string;
    filename: string;
    rowCount: number;
    createdAt: string;
    status?: string;
  }> = [],
  initialJob?: {
    operationId: string;
    state: string;
    attempt: number;
    filename: string;
    createdAt: string;
    proposal: StaffImportProposal | null;
    failureMessage: string | null;
  } | null,
  initialUrl = "/staff/import",
  jobLoader?: (proposal: StaffImportProposal) => Promise<unknown>
) {
  const proposal = {
    version: 1,
    operationId: "operation-1",
    organizationId: "org-1",
    proposalHash: "proposal-hash",
    source: { filename: "inventory.pdf", size: 100, sha256: "a".repeat(64) },
    rows: [
      {
        rowNumber: 1,
        title: "Arduino Nano",
        action: "CREATE",
        assetId: null,
        categoryId: "category-1",
        locationId: null,
        currentQuantity: null,
        currentCategoryId: null,
        currentLocationId: null,
        quantity: 5,
        receivedQuantity: 5,
        type: "QUANTITY_TRACKED",
        reason: "New item",
        ...rowOverrides,
      },
    ],
    counts: {
      CREATE: 1,
      INCREASE_QUANTITY: 0,
      NO_CHANGE: 0,
      POSSIBLE_DUPLICATE: 0,
      NEEDS_REVIEW: 0,
      IGNORE: 0,
      UPDATE_QUANTITY: 0,
      UPDATE_LOCATION: 0,
      UPDATE_CATEGORY: 0,
      AMBIGUOUS: 0,
      REJECT: 0,
    },
    createdAt: new Date().toISOString(),
    categoryOptions: [
      { id: "category-1", name: "Electronics", color: "#2878b8" },
    ],
    locationOptions: [],
    ...proposalOverrides,
  } as unknown as StaffImportProposal;
  const router = createMemoryRouter(
    [
      {
        path: "/staff/import",
        action,
        element: (
          <StaffImportPanel
            actionPath="/staff/import"
            initialProposal={startEmpty ? null : proposal}
            canCreateCategory={canCreateCategory}
            savedDrafts={savedDrafts}
            initialJob={initialJob}
          />
        ),
      },
      {
        path: "/api/ioio-staff-import-job",
        loader: jobLoader ? () => jobLoader(proposal) : undefined,
      },
    ],
    { initialEntries: [initialUrl] }
  );
  return { ...render(<RouterProvider router={router} />), router, proposal };
}

describe("StaffImportPanel review gate", () => {
  it("restores an active analysis after reloading the import route", () => {
    renderPanel(
      {},
      true,
      {},
      undefined,
      true,
      [],
      {
        operationId: "job-reload",
        state: "ANALYZING",
        attempt: 1,
        filename: "inventory.pdf",
        createdAt: new Date().toISOString(),
        proposal: null,
        failureMessage: null,
      },
      "/staff/import?importJob=job-reload"
    );
    expect(screen.getByRole("status")).toHaveTextContent("Analyzing the PDF");
  });

  it("keeps progress visible and reports polling failures inline", async () => {
    renderPanel(
      {},
      true,
      {},
      undefined,
      true,
      [],
      {
        operationId: "job-poll-error",
        state: "ANALYZING",
        attempt: 1,
        filename: "inventory.pdf",
        createdAt: new Date().toISOString(),
        proposal: null,
        failureMessage: null,
      },
      "/staff/import?importJob=job-poll-error",
      () =>
        Promise.resolve({ error: { message: "Status request interrupted" } })
    );
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Analyzing the PDF"
    );
    expect(
      await screen.findByText(/Status request interrupted/)
    ).toBeInTheDocument();
  });

  it("opens the review proposal automatically when background analysis becomes ready", async () => {
    const rendered = renderPanel(
      {},
      true,
      {},
      undefined,
      true,
      [],
      {
        operationId: "job-ready",
        state: "ANALYZING",
        attempt: 1,
        filename: "inventory.pdf",
        createdAt: new Date().toISOString(),
        proposal: null,
        failureMessage: null,
      },
      "/staff/import?importJob=job-ready",
      (panelProposal) =>
        Promise.resolve({
          error: null,
          job: {
            operationId: "job-ready",
            state: "READY",
            attempt: 1,
            filename: "inventory.pdf",
            createdAt: new Date().toISOString(),
            proposal: panelProposal,
            failureMessage: null,
          },
        })
    );
    expect(
      await screen.findByRole("heading", { name: /Pending review/ })
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(rendered.router.state.location.search).toContain(
        "importOperation=operation-1"
      )
    );
  });

  it("keeps saved import filenames compact and exposes full filename and metadata", () => {
    const filename =
      "inventory-import-for-the-long-autumn-semester-electronics-workshop.pdf";
    renderPanel({}, true, {}, undefined, true, [
      {
        operationId: "saved-import-1",
        filename,
        rowCount: 20,
        createdAt: new Date().toISOString(),
        status: "DRAFT",
      },
    ]);

    const savedImport = screen.getByRole("link", {
      name: `Open saved import ${filename}, 20 rows, draft`,
    });
    const displayedFilename = within(savedImport).getByText(filename);
    expect(displayedFilename).toHaveClass("truncate");
    expect(displayedFilename).toHaveAttribute("title", filename);
    expect(
      within(savedImport).getByText("20 rows · Draft")
    ).toBeInTheDocument();
    expect(savedImport).toHaveAttribute(
      "href",
      "/staff/import?importOperation=saved-import-1#staff-inventory-import"
    );
  });

  it.each(["persistence error", "legacy success"])(
    "does not report inventory success for upload %s",
    async (kind) => {
      // why: control failed/legacy HTTP responses without calling a real import.
      const action = vi.fn(() =>
        Promise.resolve(
          kind === "persistence error"
            ? { error: { message: "Draft persistence failed" } }
            : {
                error: null,
                kind: "import-result",
                result: {
                  operationId: "previous-operation",
                  createdIds: ["old-asset"],
                  updatedIds: [],
                  reusedIds: [],
                  failedRows: [],
                },
              }
        )
      );
      renderPanel({}, true, {}, action, true);
      fireEvent.change(screen.getByLabelText("Choose PDF file"), {
        target: {
          files: [
            new File(["%PDF-1.4"], "inventory.pdf", {
              type: "application/pdf",
            }),
          ],
        },
      });
      expect(await screen.findByRole("alert")).toHaveTextContent(
        kind === "persistence error"
          ? "Draft persistence failed"
          : "no saved review"
      );
      expect(
        screen.queryByText(/Created 1|Import finished|Applied 1/)
      ).toBeNull();
      expect(
        screen.queryByRole("heading", { name: /Pending review/ })
      ).toBeNull();
    }
  );

  it.each([1, 2, 20])(
    "puts a %s-item upload in Pending review until explicit approved Apply",
    async (count) => {
      const rows = Array.from({ length: count }, (_, index) => ({
        rowNumber: index + 1,
        title: `Arduino component ${index + 1}`,
        action: "CREATE",
        assetId: null,
        categoryId: "category-1",
        locationId: null,
        currentQuantity: null,
        currentCategoryId: null,
        currentLocationId: null,
        quantity: 5,
        receivedQuantity: 5,
        type: "QUANTITY_TRACKED",
        reason: "New item",
      })) as StaffImportProposal["rows"];
      // why: this UI test controls HTTP action responses; canonical writes are
      // separately exercised by the import service and phase-boundary tests.
      const apply = vi.fn();
      const action = vi.fn(async ({ request }: { request: Request }) => {
        const data = await request.formData();
        const intent = data.get("intent");
        if (intent === "analyze-file")
          return {
            error: null,
            kind: "import-proposal",
            proposal: view.proposal,
          };
        if (intent === "save-draft")
          return {
            error: null,
            kind: "import-draft-saved",
            operationId: "operation-1",
          };
        expect(intent).toBe("apply-import");
        const decisions = JSON.parse(String(data.get("reviewDecisions")));
        expect(decisions[0]).toMatchObject({
          decision: "APPROVE",
          quantity: 9,
        });
        apply();
        return {
          error: null,
          kind: count === 1 ? "import-complete" : "import-partial",
          proposal: {
            ...view.proposal,
            appliedRowNumbers: [1],
            savedReviewDecisions: decisions,
            implementations: [
              {
                rowNumber: 1,
                title: rows[0].title,
                quantity: 9,
                categoryLabel: "Electronics",
                locationLabel: "Unassigned",
                sourceRoom: null,
                sourceOrganization: null,
                implementedAt: new Date().toISOString(),
                assetIds: ["asset-1"],
                assetModelId: null,
              },
            ],
          },
          result: {
            operationId: "operation-1",
            persistenceVerified: true,
            appliedRowCount: 1,
            createdIds: ["asset-1"],
            updatedIds: [],
            reusedIds: [],
            failedRows: [],
            conflictRows: [],
            remainingRows: count - 1,
          },
        };
      });
      const view = renderPanel({}, true, { rows }, action, true);
      const file = screen.getByLabelText("Choose PDF file") as HTMLInputElement;
      fireEvent.change(file, {
        target: {
          files: [
            new File(["%PDF-1.4"], "inventory.pdf", {
              type: "application/pdf",
            }),
          ],
        },
      });
      expect(
        await screen.findByRole("heading", {
          name: `Pending review (${count})`,
        })
      ).toBeInTheDocument();
      expect(apply).not.toHaveBeenCalled();
      expect(screen.queryByText(/Import finished/)).toBeNull();
      const button = screen.getByRole("button", {
        name: "Apply approved changes",
      });
      expect(button).toBeDisabled();
      fireEvent.change(screen.getByLabelText(`Quantity for ${rows[0].title}`), {
        target: { value: "9" },
      });
      expect(apply).not.toHaveBeenCalled();
      fireEvent.click(
        screen.getByLabelText(`Approve ${rows[0].title} for import`)
      );
      await waitFor(() => expect(button).toBeEnabled());
      expect(apply).not.toHaveBeenCalled();
      fireEvent.click(button);
      await waitFor(() => expect(apply).toHaveBeenCalledTimes(1));
      expect(
        await screen.findByRole(
          "heading",
          { name: "Implemented (1)" },
          { timeout: 3_000 }
        )
      ).toBeInTheDocument();
      expect(
        screen.getByRole("heading", { name: `Pending review (${count - 1})` })
      ).toBeInTheDocument();
    }
  );

  it.each([false, true])(
    "shows persisted successful rows after apply (partial: %s), keeping failures pending",
    async (partial) => {
      const rows = [
        {
          rowNumber: 1,
          title: "Arduino Nano",
          action: "CREATE",
          assetId: null,
          categoryId: "category-1",
          locationId: null,
          currentQuantity: null,
          currentCategoryId: null,
          currentLocationId: null,
          quantity: 30,
          receivedQuantity: 30,
          type: "QUANTITY_TRACKED",
          reason: "New item",
        },
        ...(partial
          ? [
              {
                rowNumber: 2,
                title: "Failed battery holders",
                action: "CREATE",
                assetId: null,
                categoryId: "category-1",
                locationId: null,
                currentQuantity: null,
                currentCategoryId: null,
                currentLocationId: null,
                quantity: 10,
                receivedQuantity: 10,
                type: "QUANTITY_TRACKED",
                reason: "New item",
              },
            ]
          : []),
      ] as StaffImportProposal["rows"];
      // why: exercise the real review form and server-response handoff without inventory writes.
      const action = vi.fn(async ({ request }: { request: Request }) => {
        const form = await request.formData();
        if (form.get("intent") === "save-draft")
          return {
            error: null,
            kind: "import-draft-saved",
            operationId: "operation-1",
          };
        const decisions = JSON.parse(String(form.get("reviewDecisions")));
        expect(decisions[0].quantity).toBe(40);
        return {
          error: null,
          kind: partial ? "import-partial" : "import-complete",
          proposal: {
            version: 1,
            operationId: "operation-1",
            organizationId: "org-1",
            proposalHash: "proposal-hash",
            source: {
              filename: "inventory.pdf",
              size: 100,
              sha256: "a".repeat(64),
            },
            rows,
            counts: { CREATE: rows.length },
            createdAt: new Date().toISOString(),
            categoryOptions: [{ id: "category-1", name: "Electronics" }],
            locationOptions: [],
            savedReviewDecisions: decisions,
            appliedRowNumbers: [1],
            implementations: [
              {
                rowNumber: 1,
                title: "Arduino Nano",
                quantity: 40,
                categoryLabel: "Electronics",
                locationLabel: "B477 / A1-2",
                sourceRoom: "B477",
                sourceOrganization: "IOIO Lab",
                implementedAt: "2026-11-11T10:00:00.000Z",
                assetIds: ["asset-1"],
                assetModelId: "model-1",
              },
            ],
          },
          result: {
            operationId: "operation-1",
            persistenceVerified: true,
            appliedRowCount: 1,
            createdIds: ["asset-1"],
            updatedIds: [],
            reusedIds: [],
            failedRows: partial
              ? [{ rowNumber: 2, reason: "Write failed" }]
              : [],
            conflictRows: [],
            remainingRows: partial ? 1 : 0,
          },
        };
      });
      renderPanel({}, true, { rows }, action);
      fireEvent.change(screen.getByLabelText("Quantity for Arduino Nano"), {
        target: { value: "40" },
      });
      fireEvent.click(screen.getByLabelText("Approve Arduino Nano for import"));
      if (partial)
        fireEvent.click(
          screen.getByLabelText("Approve Failed battery holders for import")
        );
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Apply approved changes" })
        ).toBeEnabled()
      );
      fireEvent.click(
        screen.getByRole("button", { name: "Apply approved changes" })
      );
      const link = await screen.findByRole("link", {
        name: "View Shelf asset",
      });
      const implemented = link.closest("table")!;
      expect(
        screen.getByRole("heading", { name: /^Implemented/ })
      ).toBeInTheDocument();
      expect(within(implemented).getByText("Arduino Nano")).toBeInTheDocument();
      expect(within(implemented).getByText("40")).toBeInTheDocument();
      expect(within(implemented).getByText("Electronics")).toBeInTheDocument();
      expect(within(implemented).getByText("B477 / A1-2")).toBeInTheDocument();
      expect(
        within(implemented).getByText("Room B477 · IOIO Lab")
      ).toBeInTheDocument();
      expect(link).toHaveAttribute("href", "/assets/asset-1");
      expect(implemented.querySelector("time")).toHaveAttribute(
        "datetime",
        "2026-11-11T10:00:00.000Z"
      );
      expect(screen.queryByLabelText("Quantity for Arduino Nano")).toBeNull();
      if (partial) {
        expect(
          screen.getByLabelText("Quantity for Failed battery holders")
        ).toBeInTheDocument();
        expect(
          within(implemented).queryByText("Failed battery holders")
        ).toBeNull();
      }
    }
  );

  it("caps the quantity input inside a spaced column while retaining responsive table scrolling", () => {
    renderPanel({ quantity: 1000000, receivedQuantity: 1000000 });
    const input = screen.getByLabelText("Quantity for Arduino Nano");
    expect(input).toHaveValue(1000000);
    expect(input.closest("label")?.className).toContain("max-w-[96px]");
    expect(input.closest("td")?.className).toContain("w-[120px]");
    expect(input.closest("td")?.className).toContain("pr-4");
    expect(
      screen.getByRole("columnheader", { name: "Qty" }).className
    ).toContain("w-[120px]");
  });

  it("offers a PDF-only upload with the reviewed import explanation", () => {
    const { container } = renderPanel({});

    expect(
      screen.getByText(
        "Upload a supplier invoice or inventory PDF to prepare a reviewed Shelf import proposal. Nothing changes until staff applies approved rows."
      )
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Choose PDF file")).toHaveAttribute(
      "accept",
      "application/pdf,.pdf"
    );
    expect(
      screen.queryByRole("link", { name: /CSV|Excel|XLSX/i })
    ).not.toBeInTheDocument();
    expect(container.querySelector('[name="spreadsheetSheet"]')).toBeNull();
    expect(container.querySelector('[name="spreadsheetHeaderRow"]')).toBeNull();
    expect(container.textContent).not.toMatch(/CSV|Excel|XLSX|spreadsheet/i);
  });

  it("keeps the review controls compact and the edit panel structured", () => {
    renderPanel(
      {
        action: "CREATE",
        locationId: "location-1",
        locationLabel: "Development Boards Drawer",
      },
      true,
      {
        locationOptions: [
          {
            id: "location-1",
            name: "Development Boards Drawer",
            pathLabel: "Development Boards Drawer",
            operational: false,
            currentUnits: 0,
            parentId: null,
          },
        ],
      }
    );

    expect(screen.getByRole("columnheader", { name: "Product" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Qty" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Category" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Location" })).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "Image" })).toBeNull();
    expect(screen.getByRole("columnheader", { name: "Status" })).toBeTruthy();
    const editHeader = screen.getByRole("columnheader", { name: "Actions" });
    expect(editHeader.className).toContain("w-[148px]");
    expect(screen.getByRole("table").className).toContain("min-w-[840px]");
    expect(screen.getByText("Ready")).toBeTruthy();
    expect(screen.getByText("Development Boards Drawer")).toBeTruthy();

    const filename = screen.getByRole("heading", { name: "inventory.pdf" });
    const header = filename.parentElement?.parentElement;
    expect(header).toBeTruthy();
    const headerButtons = within(header!).getAllByRole("button");
    expect(headerButtons).toEqual([
      screen.getByRole("button", { name: "Apply approved changes" }),
      screen.getByRole("button", { name: "Cancel" }),
    ]);
    expect(
      screen.getByText(
        "Draft · Review edits save automatically. Nothing changes in Shelf until Apply."
      )
    ).toBeTruthy();
    expect(
      screen.queryByText(/approved ·|need review ·|products ready for review ·/)
    ).toBeNull();
    expect(screen.queryByText("Draft saved automatically.")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Approve selected safe rows" })
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Import selected" })
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Ignore selected" })
    ).toBeNull();

    const row = screen.getByRole("row", { name: /Arduino Nano/ });
    expect(within(row).getByRole("button", { name: "Edit" })).toBeVisible();
    expect(within(row).queryByRole("button", { name: "Import" })).toBeNull();
    expect(within(row).queryByRole("button", { name: "Approve" })).toBeNull();
    expect(within(row).queryByRole("button", { name: "Ignore" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const editor = screen.getByRole("group", { name: "Edit Arduino Nano" });
    expect(
      within(editor).getByRole("heading", { name: "Edit asset" })
    ).toBeTruthy();
    expect(within(editor).queryByText("Product")).toBeNull();
    expect(within(editor).queryByText("Inventory")).toBeNull();
    expect(within(editor).queryByText("Placement")).toBeNull();
    expect(within(editor).queryByLabelText("Upload image")).toBeNull();
    expect(within(editor).queryByLabelText("Shelf match")).toBeNull();
    expect(within(editor).queryByText("Shelf match")).toBeNull();
    const itemName = within(editor).getByLabelText("Item name");
    fireEvent.change(itemName, { target: { value: "Arduino Nano ESP32" } });
    expect(itemName).toHaveValue("Arduino Nano ESP32");
    expect(within(editor).getByLabelText("Inventory quantity")).toBeTruthy();
    expect(within(editor).getByLabelText("Tracking mode")).toHaveValue(
      "QUANTITY_TRACKED"
    );
    expect(within(editor).getByLabelText("Consumption type")).toBeTruthy();
    expect(within(editor).queryByLabelText("Unit of measure")).toBeNull();
    expect(within(editor).queryByLabelText("Minimum quantity")).toBeNull();
    expect(within(editor).getByLabelText("Category")).toBeTruthy();
    expect(
      within(editor).getByRole("button", { name: "Location" })
    ).toBeTruthy();
    const layout = editor.querySelector(":scope > div.grid");
    expect(layout?.className).toContain("items-start");
    expect(layout?.className).toContain("grid-cols-1");
    expect(layout?.className).toContain(
      "lg:grid-cols-[minmax(0,1.4fr)_minmax(220px,0.8fr)]"
    );
    expect(layout?.className).not.toContain("h-full");
    expect(editor.className).toContain("border-gray-200");
    expect(editor.className).toContain("p-3");
    const description = within(editor).getByLabelText("Description");
    expect(description.className).toContain("w-full");
    expect(description.className).toContain("min-w-0");
    expect(description.className).toContain("min-h-[100px]");
    expect(description.className).toContain("resize-y");
    expect(description.closest("label")?.className).toContain("max-w-[512px]");
    expect(description).toHaveAttribute("rows", "4");
    expect(within(editor).queryByText("Image")).toBeNull();
    const orderedFields = [
      itemName,
      within(editor).getByLabelText("Inventory quantity"),
      within(editor).getByRole("button", { name: "Location" }),
      within(editor).getByLabelText("Category"),
      within(editor).getByLabelText("Tracking mode"),
      within(editor).getByLabelText("Consumption type"),
      description,
    ];
    expect(
      orderedFields.every(
        (field, index) =>
          index === orderedFields.length - 1 ||
          Boolean(
            field.compareDocumentPosition(orderedFields[index + 1]) &
              Node.DOCUMENT_POSITION_FOLLOWING
          )
      )
    ).toBe(true);
    expect(editor.querySelector("input")?.className).toContain("min-w-0");
    expect(editor.querySelector("input")?.className).toContain("w-full");
    expect(editor.querySelector("[class*='overflow-x']")).toBeNull();
    expect(editor.textContent).not.toContain("Quantity settings");
    expect(within(editor).queryByRole("button", { name: "Import" })).toBeNull();
    expect(
      within(editor).queryByRole("button", { name: "Approve" })
    ).toBeNull();
    expect(within(editor).queryByRole("button", { name: "Ignore" })).toBeNull();
  });
  it("offers Edit for unresolved details without showing legacy image statuses", () => {
    renderPanel({
      locationId: null,
      locationResolution: "UNMATCHED",
      action: "NEEDS_REVIEW",
      productImageProposal: {
        status: "IMAGE_NOT_FOUND",
        failureReason: "SEARCH_PROVIDER_NOT_CONFIGURED",
      },
    });

    expect(screen.queryByText("No reliable image found")).toBeNull();
    expect(screen.getByText("Needs review")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Import" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(
      screen.queryByText("Image search is unavailable right now.")
    ).toBeNull();
    expect(
      screen.queryByText(
        /SEARCH_PROVIDER_NOT_CONFIGURED|Search Provider Not Configured/
      )
    ).toBeNull();
    expect(screen.getByLabelText("Inventory quantity")).toBeTruthy();
  });

  it("shows source lab/room/bin separately and submits the explicit estimate and child location", async () => {
    let submitted: FormData | undefined;
    // why: capture the router form boundary without performing inventory writes.
    const action = vi.fn(async ({ request }: { request: Request }) => {
      const form = await request.formData();
      if (form.get("intent") === "save-draft")
        return {
          error: null,
          kind: "import-draft-saved",
          operationId: "operation-1",
        };
      submitted = form;
      return {
        error: null,
        kind: "import-in-progress",
        operationId: "operation-1",
      };
    });
    renderPanel(
      {
        title: "U-shaped jumper wires",
        quantity: 150,
        receivedQuantity: null,
        quantityStatus: "UNKNOWN",
        quantityIsEstimated: true,
        sourceQuantity: 150,
        sourceOrganization: "IOIO Lab",
        sourceRoom: "B477",
        sourceStorageLocation: "A1-3",
        roomLocationId: "room-b477",
        locationId: "bin-A1-3",
      },
      true,
      {
        locationOptions: [
          {
            id: "bin-A1-3",
            name: "A1-3",
            pathLabel: "IOIO Lab · B477 · A1-3",
            parentId: "room-b477",
            operational: false,
            currentUnits: 0,
          },
        ],
      },
      action
    );
    fireEvent.click(screen.getByText("Details"));
    expect(screen.getByText("Source lab: IOIO Lab")).toBeVisible();
    expect(screen.getByText("Source room: B477")).toBeVisible();
    expect(screen.getByText("Source storage/bin: A1-3")).toBeVisible();
    expect(
      screen.getByText("Source estimated quantity: 150 (confirm during review)")
    ).toBeVisible();
    fireEvent.click(
      screen.getByLabelText("Approve U-shaped jumper wires for import")
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Apply approved changes" })
      ).toBeEnabled()
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Apply approved changes" })
    );
    await waitFor(() => expect(submitted).toBeDefined());
    const decisions = JSON.parse(String(submitted?.get("reviewDecisions")));
    expect(decisions[0]).toMatchObject({
      title: "U-shaped jumper wires",
      quantity: 150,
      locationId: "bin-A1-3",
    });
  });

  it("uses row checkboxes as approval and applies only checked rows", async () => {
    const rows = ["Arduino Nano", "USB-C Cable"].map((title, index) => ({
      rowNumber: index + 1,
      title,
      action: "CREATE",
      assetId: null,
      categoryId: "category-1",
      locationId: null,
      quantity: 5,
      receivedQuantity: 5,
      type: "QUANTITY_TRACKED",
      reason: "New item",
    }));
    let submitted: FormData | undefined;
    const action = vi.fn(async ({ request }: { request: Request }) => {
      const form = await request.formData();
      if (form.get("intent") === "save-draft") {
        return {
          error: null,
          kind: "import-draft-saved",
          operationId: "operation-1",
        };
      }
      submitted = form;
      return {
        error: null,
        kind: "import-in-progress",
        operationId: "operation-1",
      };
    });
    renderPanel({}, true, { rows } as Partial<StaffImportProposal>, action);

    const firstRow = screen.getByLabelText("Approve Arduino Nano for import");
    const secondRow = screen.getByLabelText("Approve USB-C Cable for import");
    expect(firstRow).not.toBeChecked();
    expect(secondRow).not.toBeChecked();
    expect(
      screen.getByRole("button", { name: "Apply approved changes" })
    ).toBeDisabled();

    fireEvent.click(firstRow);
    expect(firstRow).toBeChecked();
    expect(screen.queryByText("1 selected")).toBeNull();
    fireEvent.click(firstRow);
    expect(firstRow).not.toBeChecked();
    expect(
      screen.getByRole("button", { name: "Apply approved changes" })
    ).toBeDisabled();

    fireEvent.click(firstRow);
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Apply approved changes" })
      ).toBeEnabled();
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Apply approved changes" })
    );
    await waitFor(() => expect(submitted).toBeDefined());
    expect(submitted?.get("intent")).toBe("apply-import");
    const decisions = JSON.parse(String(submitted?.get("reviewDecisions")));
    expect(
      decisions.map(
        (decision: { decision: string | null }) => decision.decision
      )
    ).toEqual(["APPROVE", null]);
    expect(decisions[0]).toMatchObject({
      productChoice: "NEW",
      unitOfMeasure: "pcs",
      consumptionType: "TWO_WAY",
      minQuantity: null,
    });
    expect(submitted?.get("rowNumbers")).toBeNull();
  });
  it("keeps Needs review rows disabled until their required issue is resolved", () => {
    renderPanel({
      title: "USB-C Cable",
      action: "NEEDS_REVIEW",
      categoryId: null,
      categoryResolution: "NEW_PROPOSED",
      proposedCategoryName: "Cables",
    });

    const checkbox = screen.getByLabelText("Approve USB-C Cable for import");
    expect(checkbox).toBeDisabled();
    expect(screen.getByText("Needs review")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Apply approved changes" })
    ).toBeDisabled();
    fireEvent.click(checkbox);
    expect(checkbox).not.toBeChecked();
    expect(
      screen.queryByRole("button", { name: "Approve selected safe rows" })
    ).toBeNull();
  });
  it("keeps quantity tracking quiet and requires confirmation for individual tracking", () => {
    renderPanel({
      trackingReason: "Default for identical stock and components.",
    });
    expect(screen.queryByText("Individual tracking")).toBeNull();
    expect(screen.getByText("Quantity tracked")).toBeTruthy();
    expect(
      screen.queryByText(
        /Individual tracking suggested|QR tracked|Tracking review required/i
      )
    ).toBeNull();
  });

  it("defaults source individual suggestions to quantity and lets staff select individual tracking", () => {
    renderPanel({
      type: "INDIVIDUAL",
      trackingSource: "SOURCE_EXPLICIT",
      trackingReasonCode: "EXPLICIT_SERIALIZED_SOURCE",
      trackingReason:
        "The source explicitly marks this item for individual tracking.",
    });

    expect(screen.queryByText("Individual tracking")).toBeNull();
    expect(screen.getByText("Quantity tracked")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const trackingMode = screen.getByLabelText("Tracking mode");
    expect(trackingMode).toHaveValue("QUANTITY_TRACKED");
    fireEvent.change(trackingMode, { target: { value: "INDIVIDUAL" } });
    expect(screen.getByText("Individual tracking")).toBeTruthy();
    expect(screen.getByText("Individual / QR tracked")).toBeTruthy();
    const approval = screen.getByLabelText("Approve Arduino Nano for import");
    expect(approval).toBeDisabled();
    const confirmation = screen.getByLabelText(
      "Confirm separate individual QR-tracked assets on Apply."
    );
    expect(confirmation).not.toBeChecked();
    fireEvent.click(confirmation);
    expect(approval).toBeEnabled();
    fireEvent.click(approval);
    expect(approval).toBeChecked();
  });

  it("normalizes an unconfirmed legacy individual draft to the quantity default", () => {
    renderPanel(
      { type: "INDIVIDUAL", trackingSource: "SOURCE_EXPLICIT" },
      true,
      {
        savedReviewDecisions: [
          {
            rowNumber: 1,
            decision: null,
            type: "INDIVIDUAL",
            trackingModeConfirmed: false,
          },
        ],
      }
    );

    expect(screen.queryByText("Individual tracking")).toBeNull();
    expect(screen.getByText("Quantity tracked")).toBeTruthy();
  });

  it("preserves a manually selected individual mode in a saved draft", () => {
    renderPanel({ trackingSource: "DETERMINISTIC_DEFAULT" }, true, {
      savedReviewDecisions: [
        {
          rowNumber: 1,
          decision: null,
          type: "INDIVIDUAL",
          trackingModeConfirmed: false,
          trackingModeSelectedByStaff: true,
        },
      ],
    });

    expect(screen.getByText("Individual tracking")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(
      screen.getByLabelText(
        "Confirm separate individual QR-tracked assets on Apply."
      )
    ).not.toBeChecked();
  });

  it("keeps quantity tracking as the review default for imported rows", () => {
    renderPanel({ type: "INDIVIDUAL", trackingSource: "SOURCE_EXPLICIT" });
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Tracking mode"), {
      target: { value: "QUANTITY_TRACKED" },
    });

    expect(
      screen.queryByText(
        "Confirm separate individual QR-tracked assets on Apply."
      )
    ).toBeNull();
    expect(
      screen.getByLabelText("Approve Arduino Nano for import")
    ).toBeEnabled();
  });

  it("locks tracking mode when a row uses an existing Shelf model", () => {
    renderPanel({
      assetId: "existing-asset",
      type: "INDIVIDUAL",
      trackingSource: "EXISTING_MODEL",
      matchCandidates: [
        {
          id: "existing-asset",
          title: "Arduino Nano",
          quantity: null,
          type: "INDIVIDUAL",
          category: "Electronics",
          location: null,
          expectedAssetState: {
            assetId: "existing-asset",
            title: "Arduino Nano",
            type: "INDIVIDUAL",
            quantity: null,
            categoryId: "category-1",
            locationIds: [],
            assetModelId: "model-1",
          },
        },
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));

    expect(screen.queryByLabelText("Shelf match")).toBeNull();
    expect(screen.getByLabelText("Tracking mode")).toBeDisabled();
    expect(
      screen.queryByText(
        "Confirm separate individual QR-tracked assets on Apply."
      )
    ).toBeNull();
  });

  it("uses a staff-friendly description source and hides image diagnostics", () => {
    renderPanel({
      assetModelDescription: "Wireless RP2350 microcontroller board.",
      assetModelDescriptionSource: "SOURCE",
      productImageProposal: {
        status: "IMAGE_NOT_FOUND",
        failureReason: "SEARCH_PROVIDER_NOT_CONFIGURED",
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));

    expect(screen.getByLabelText("Description")).toHaveValue(
      "Wireless RP2350 microcontroller board."
    );
    expect(screen.getByText("Source: Import document")).toBeTruthy();
    expect(screen.queryByText("No reliable image found.")).toBeNull();
    expect(
      screen.queryByText("Image search is unavailable right now.")
    ).toBeNull();
    expect(
      screen.queryByText(
        /SEARCH_PROVIDER_NOT_CONFIGURED|Search Provider Not Configured/
      )
    ).toBeNull();
  });

  it("shows unresolved category and location as choices", () => {
    renderPanel(
      { categoryId: null, locationId: null, category: null, location: null },
      true,
      {
        locationOptions: [
          {
            id: "location-1",
            name: "Shelf",
            pathLabel: "Lab / Shelf",
            operational: false,
            currentUnits: 0,
            parentId: null,
          },
        ],
      }
    );

    expect(screen.getByText("Choose category")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Location for Arduino Nano" })
    ).toHaveTextContent("Choose location");
    expect(screen.getByLabelText("Category for Arduino Nano")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByLabelText("Location")).toBeTruthy();
  });

  it("does not repeat approval counts under the concise header", () => {
    renderPanel(
      {
        action: "CREATE",
        categoryId: null,
        locationId: null,
        category: null,
        location: null,
        mouserLineItem: true,
      },
      true,
      {
        source: {
          filename: "mouser.pdf",
          size: 100,
          sha256: "a".repeat(64),
          extractionProvider: "mouser-deterministic+claude-enrichment:v2",
        },
      }
    );

    expect(screen.getByRole("heading", { name: "mouser.pdf" })).toBeTruthy();
    expect(screen.getByText("1 product ready for review")).toBeTruthy();
    expect(
      screen.queryByText(
        /products ready for review ·|need review ·|unassigned category|unassigned location/
      )
    ).toBeNull();
    expect(
      screen.getByText(
        "Location assignment is optional when applying the import."
      )
    ).toBeTruthy();
  });
  it("shows medium-confidence suggestions without silently selecting them", () => {
    renderPanel(
      {
        categoryId: null,
        locationId: null,
        category: null,
        location: null,
        suggestedCategoryId: "category-1",
        categorySuggestionConfidence: 0.65,
        suggestedLocationId: "location-1",
        locationSuggestionConfidence: 0.65,
      },
      true,
      {
        locationOptions: [
          {
            id: "location-1",
            name: "Sensors Drawer",
            pathLabel: "Electronics Room / Sensors Drawer",
            operational: false,
            currentUnits: 0,
            parentId: null,
          },
        ],
      }
    );

    expect(screen.getByText("Suggested: Electronics · choose")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Location for Arduino Nano" })
    );
    expect(screen.getByText("Suggested", { selector: "p" })).toBeTruthy();
    expect(
      screen.getByRole("option", {
        name: "Electronics Room / Sensors Drawer",
      })
    ).toBeTruthy();
    expect(screen.getByLabelText("Category for Arduino Nano")).toHaveValue("");
  });

  it("keeps a Needs review row unapproved while category is unresolved", () => {
    renderPanel({
      action: "NEEDS_REVIEW",
      categoryId: null,
      categoryResolution: "NEW_PROPOSED",
      proposedCategoryName: "Electronics",
    });

    expect(
      screen.getByLabelText("Approve Arduino Nano for import")
    ).toBeDisabled();

    expect(
      screen.getByRole("button", { name: "Apply approved changes" })
    ).toBeDisabled();
    expect(screen.getByRole("columnheader", { name: "Status" })).toBeTruthy();
  });

  it.each([
    [
      "ambiguous location",
      { action: "NEEDS_REVIEW", locationResolution: "AMBIGUOUS" },
    ],
    ["invalid row", { action: "REJECT" }],
  ])("keeps Apply disabled for an %s", (_label, row) => {
    renderPanel(row);

    const approval = screen.getByLabelText("Approve Arduino Nano for import");
    expect(approval).not.toBeChecked();
    expect(
      screen.getByRole("button", { name: "Apply approved changes" })
    ).toBeDisabled();
  });

  it("enables Apply immediately and still auto-saves required decisions", async () => {
    const saveAction = vi.fn(() =>
      Promise.resolve({
        error: null,
        kind: "import-draft-saved",
        operationId: "operation-1",
      })
    );
    renderPanel(
      { action: "CREATE", type: "QUANTITY_TRACKED" },
      true,
      {},
      saveAction
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByLabelText("Approve Arduino Nano for import"));

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Apply approved changes" })
      ).toBeEnabled();
    });
    await waitFor(() => expect(saveAction).toHaveBeenCalledOnce());
    expect(screen.getByLabelText("Tracking mode")).toHaveValue(
      "QUANTITY_TRACKED"
    );
  });

  it("submits Apply and exits the pending state after success", async () => {
    let finishAction!: (result: unknown) => void;
    const applyAction = vi.fn(async ({ request }: { request: Request }) => {
      const form = await request.formData();
      if (form.get("intent") === "save-draft") {
        return {
          error: null,
          kind: "import-draft-saved",
          operationId: "operation-1",
        };
      }
      return new Promise((resolve) => {
        finishAction = resolve;
      });
    });
    renderPanel(
      { action: "CREATE", type: "QUANTITY_TRACKED" },
      true,
      {},
      applyAction
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByLabelText("Approve Arduino Nano for import"));

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Apply approved changes" })
      ).toBeEnabled();
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Apply approved changes" })
    );

    await waitFor(() => expect(applyAction).toHaveBeenCalledTimes(2));
    expect(
      await screen.findByText("Applying approved changes...")
    ).toBeTruthy();
    finishAction({
      error: null,
      kind: "import-result",
      result: {
        operationId: "operation-1",
        persistenceVerified: true,
        appliedRowCount: 1,
        createdIds: ["asset-1"],
        updatedIds: [],
        reusedIds: [],
        failedRows: [],
        conflictRows: [],
      },
    });

    await waitFor(() => {
      expect(screen.queryByText("Applying approved changes...")).toBeNull();
      expect(screen.getByText("Pending review")).toBeTruthy();
    });
  });

  it("returns to usable review state after a server validation error", async () => {
    const applyAction = vi.fn(async ({ request }: { request: Request }) => {
      const form = await request.formData();
      return form.get("intent") === "save-draft"
        ? {
            error: null,
            kind: "import-draft-saved",
            operationId: "operation-1",
          }
        : { error: { message: "The proposal changed; review it again." } };
    });
    renderPanel(
      { action: "CREATE", type: "QUANTITY_TRACKED" },
      true,
      {},
      applyAction
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByLabelText("Approve Arduino Nano for import"));

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Apply approved changes" })
      ).toBeEnabled();
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Apply approved changes" })
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The proposal changed; review it again."
    );
    expect(applyAction).toHaveBeenCalled();
    expect(screen.queryByText("Applying approved changes...")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Apply approved changes" })
    ).toBeEnabled();
  });

  it("keeps new-category approval unresolved when Shelf denies category creation", () => {
    renderPanel(
      {
        action: "NEEDS_REVIEW",
        categoryId: null,
        categoryResolution: "NEW_PROPOSED",
        proposedCategoryName: "Sensors",
      },
      false
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(
      screen.getByRole("checkbox", { name: /Allow creating this category/i })
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Apply approved changes" })
    ).toBeDisabled();
  });

  it("shows the selected category and location in the review summary", () => {
    renderPanel(
      {
        action: "NEEDS_REVIEW",
        categoryId: null,
        category: "Cables",
        suggestedCategory: "Cables",
        categoryResolution: "ARCHIVED_MATCH",
        locationId: null,
        quantity: 20,
        type: "QUANTITY_TRACKED",
      },
      true,
      {
        categoryOptions: [
          {
            id: "active-cables",
            name: "Cables & adapters",
            color: "#2878b8",
            archived: false,
          },
          {
            id: "archived-cables",
            name: "Cables",
            color: "#777777",
            archived: true,
          },
        ],
        locationOptions: [
          {
            id: "container-1",
            name: "Container A1-1.1",
            pathLabel: "IOIO Lab – B477 · Shelf A1 · Container A1-1.1",
            parentId: "shelf-a1",
            currentUnits: 18,
            operational: false,
          },
        ],
      }
    );

    fireEvent.change(screen.getByLabelText("Category for Arduino Nano"), {
      target: { value: "active-cables" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("button", { name: "Location" }));
    fireEvent.click(
      screen.getByRole("option", {
        name: "IOIO Lab – B477 · Shelf A1 · Container A1-1.1",
      })
    );
    fireEvent.click(screen.getByText("Details"));

    expect(screen.getByLabelText("Category for Arduino Nano")).toHaveValue(
      "active-cables"
    );
    expect(
      screen.getAllByText("IOIO Lab – B477 · Shelf A1 · Container A1-1.1")
        .length
    ).toBeGreaterThanOrEqual(2);
    expect(
      screen.getByText(
        "Location capacity context: 18 current units; 20 proposed units; capacity not configured."
      )
    ).toBeTruthy();
    expect(
      screen.queryByText(
        "Matching category is archived; choose an active category."
      )
    ).toBeNull();
  });

  it("shows one compact row and keeps source and confidence details collapsed", () => {
    renderPanel(
      {
        title: "Relay Module",
        action: "NEEDS_REVIEW",
        supplierPartNumber: "713-101010001",
        manufacturerPartNumber: "101010001",
        categoryId: null,
        categoryResolution: "NEW_PROPOSED",
        proposedCategoryName: "Electronics",
        quantity: 4,
        orderedQuantity: null,
        receivedQuantity: null,
        type: "QUANTITY_TRACKED",
        categoryConfidence: "Medium",
        categoryReason: "An electronic component category is likely.",
        enrichmentConfidence: 0.83,
        sourceEvidence: [
          {
            sourceRef: "page-1-line-1",
            page: 1,
            text: "Private source excerpt for the relay module",
          },
        ],
      },
      true,
      {
        counts: {
          CREATE: 0,
          INCREASE_QUANTITY: 0,
          NO_CHANGE: 0,
          POSSIBLE_DUPLICATE: 0,
          NEEDS_REVIEW: 1,
          IGNORE: 0,
          UPDATE_QUANTITY: 0,
          UPDATE_LOCATION: 0,
          UPDATE_CATEGORY: 0,
          AMBIGUOUS: 0,
          REJECT: 0,
        },
      }
    );

    expect(screen.getAllByRole("row")).toHaveLength(2);
    expect(screen.getByText("1 product ready for review")).toBeTruthy();
    expect(screen.getByText("713-101010001")).not.toBeVisible();
    expect(screen.getByText("101010001")).not.toBeVisible();
    expect(screen.queryByRole("columnheader", { name: "Tracking" })).toBeNull();
    expect(screen.getByRole("columnheader", { name: "Category" })).toBeTruthy();
    expect(screen.queryByText("Ordered quantity:")).toBeNull();
    expect(screen.queryByText("Received quantity:")).toBeNull();
    expect(
      screen.getByText("Private source excerpt for the relay module")
    ).not.toBeVisible();
    expect(
      screen.getByText(/An electronic component category is likely\./)
    ).not.toBeVisible();
    expect(screen.queryByText("INCREASE_QUANTITY")).toBeNull();
    expect(screen.queryByText("CREATE: 0")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Approve safe matches" })
    ).toBeNull();
    expect(screen.getByRole("columnheader", { name: "Status" })).toBeTruthy();
    expect(screen.queryByText("QUANTITY_TRACKED")).toBeNull();
    fireEvent.click(screen.getByText("Details"));
    expect(screen.getByText("713-101010001")).toBeVisible();
    expect(screen.getByText("101010001")).toBeVisible();
    expect(screen.getByText("Tracking:").parentElement).toHaveTextContent(
      "Tracking: Quantity"
    );
  });

  it("keeps the compact quantity and expanded editor synchronized", () => {
    renderPanel({ quantity: 4, receivedQuantity: 4, type: "QUANTITY_TRACKED" });
    const compact = screen.getByRole("spinbutton", {
      name: "Quantity for Arduino Nano",
    });
    expect(compact).toHaveValue(4);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const quantity = screen.getByLabelText("Inventory quantity");
    expect(quantity).toHaveValue(4);
    fireEvent.change(quantity, { target: { value: "7" } });
    expect(compact).toHaveValue(7);
    fireEvent.change(compact, { target: { value: "40" } });
    expect(quantity).toHaveValue(40);
  });

  it("renders missing quantities as blank editable fields without a fallback", () => {
    renderPanel({ quantity: null, receivedQuantity: null });
    const input = screen.getByRole("spinbutton", {
      name: "Quantity for Arduino Nano",
    });
    expect(input).toHaveValue(null);
    expect(input).toHaveAttribute("min", "1");
    expect(input).toHaveAttribute("step", "1");
    expect(screen.getByText("Quantity required")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Apply approved changes" })
    ).toBeDisabled();
    fireEvent.change(input, { target: { value: "1000" } });
    expect(input).toHaveValue(1000);
    fireEvent.change(input, { target: { value: "" } });
    expect(input).toHaveValue(null);
    expect(screen.getByText("Quantity required")).toBeVisible();
  });

  it.each([
    [{ quantity: 30, receivedQuantity: null }, 30],
    [{ sourceQuantity: 25, quantity: 30, receivedQuantity: 30 }, 25],
    [{ sourceQuantity: 1000, quantity: null, receivedQuantity: null }, 1000],
  ])(
    "prefills the source quantity before candidate values: %j",
    (row, expected) => {
      renderPanel(row);
      expect(
        screen.getByRole("spinbutton", { name: "Quantity for Arduino Nano" })
      ).toHaveValue(expected);
    }
  );

  it("keeps a cleared source quantity blank across category edits", () => {
    renderPanel({ sourceQuantity: 30, quantity: 1, receivedQuantity: 1 });
    const input = screen.getByRole("spinbutton", {
      name: "Quantity for Arduino Nano",
    });
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Category for Arduino Nano"), {
      target: { value: "" },
    });
    expect(input).toHaveValue(null);
    expect(screen.getByText("Quantity required")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Apply approved changes" })
    ).toBeDisabled();
  });

  it("keeps a saved staff quantity ahead of source and helper quantities", () => {
    renderPanel(
      { sourceQuantity: 30, quantity: 1, receivedQuantity: 1 },
      true,
      {
        savedReviewDecisions: [{ rowNumber: 1, quantity: 40 }],
      } as Partial<StaffImportProposal>
    );
    expect(
      screen.getByRole("spinbutton", { name: "Quantity for Arduino Nano" })
    ).toHaveValue(40);
  });

  it.each(["-1", "0", "1.5", "1000001"])(
    "shows an inline error and blocks Apply for invalid quantity %s",
    (value) => {
      renderPanel({ quantity: 30, receivedQuantity: 30 });
      const input = screen.getByRole("spinbutton", {
        name: "Quantity for Arduino Nano",
      });
      fireEvent.change(input, { target: { value } });
      expect(input).toHaveValue(Number(value));
      expect(input).toHaveAttribute("aria-invalid", "true");
      expect(
        screen.getByText("Enter a whole number from 1 to 1,000,000.")
      ).toBeVisible();
      expect(
        screen.getByRole("button", { name: "Apply approved changes" })
      ).toBeDisabled();
      fireEvent.change(screen.getByLabelText("Category for Arduino Nano"), {
        target: { value: "" },
      });
      expect(input).toHaveValue(Number(value));
    }
  );

  it("preserves row selections and edited quantities when another row changes", () => {
    const rows = ["First item", "Second item"].map((title, index) => ({
      rowNumber: index + 1,
      title,
      action: "CREATE",
      assetId: null,
      categoryId: "category-1",
      locationId: null,
      currentQuantity: null,
      currentCategoryId: null,
      currentLocationId: null,
      quantity: 30,
      receivedQuantity: 30,
      type: "QUANTITY_TRACKED",
      reason: "New item",
    }));
    renderPanel({}, true, { rows } as Partial<StaffImportProposal>);
    const firstApproval = screen.getByLabelText(
      "Approve First item for import"
    );
    const secondApproval = screen.getByLabelText(
      "Approve Second item for import"
    );
    fireEvent.click(firstApproval);
    fireEvent.click(secondApproval);
    const first = screen.getByRole("spinbutton", {
      name: "Quantity for First item",
    });
    const second = screen.getByRole("spinbutton", {
      name: "Quantity for Second item",
    });
    fireEvent.change(first, { target: { value: "40" } });
    fireEvent.change(second, { target: { value: "1000" } });
    expect(first).toHaveValue(40);
    expect(second).toHaveValue(1000);
    expect(firstApproval).toBeChecked();
    expect(secondApproval).toBeChecked();
    fireEvent.change(screen.getByLabelText("Category for Second item"), {
      target: { value: "" },
    });
    expect(first).toHaveValue(40);
    expect(second).toHaveValue(1000);
    expect(firstApproval).toBeChecked();
  });

  it.each([40, 1000])(
    "preserves and submits staff quantity %s across category and other row edits",
    async (editedQuantity) => {
      let submitted: FormData | undefined;
      // why: capture the review action boundary without creating inventory.
      const action = vi.fn(async ({ request }: { request: Request }) => {
        const form = await request.formData();
        if (form.get("intent") === "save-draft")
          return {
            error: null,
            kind: "import-draft-saved",
            operationId: "operation-1",
          };
        submitted = form;
        return {
          error: null,
          kind: "import-in-progress",
          operationId: "operation-1",
        };
      });
      renderPanel(
        { sourceQuantity: 30, quantity: 1, receivedQuantity: 1 },
        true,
        {},
        action
      );
      const input = screen.getByRole("spinbutton", {
        name: "Quantity for Arduino Nano",
      });
      expect(input).toHaveValue(30);
      fireEvent.change(input, { target: { value: String(editedQuantity) } });
      fireEvent.change(screen.getByLabelText("Category for Arduino Nano"), {
        target: { value: "" },
      });
      expect(input).toHaveValue(editedQuantity);
      fireEvent.change(screen.getByLabelText("Category for Arduino Nano"), {
        target: { value: "category-1" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Edit" }));
      fireEvent.change(screen.getByLabelText("Item name"), {
        target: { value: "Edited Arduino Nano" },
      });
      expect(input).toHaveValue(editedQuantity);
      fireEvent.click(screen.getByLabelText("Approve Arduino Nano for import"));
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Apply approved changes" })
        ).toBeEnabled()
      );
      fireEvent.click(
        screen.getByRole("button", { name: "Apply approved changes" })
      );
      await waitFor(() => expect(submitted).toBeDefined());
      const decisions = JSON.parse(String(submitted?.get("reviewDecisions")));
      expect(decisions[0]).toMatchObject({
        quantity: editedQuantity,
        title: "Edited Arduino Nano",
      });
      expect(decisions[0]).not.toHaveProperty("quantityInput");
    }
  );

  it("labels a concrete existing Shelf candidate as a possible match", () => {
    renderPanel({
      action: "POSSIBLE_DUPLICATE",
      matchCandidates: [
        {
          id: "asset-model-1",
          title: "Relay Module",
          quantity: 4,
          type: "QUANTITY_TRACKED",
          category: "Electronics",
          location: null,
        },
      ],
    });

    expect(screen.getByText("Needs review")).toBeTruthy();
    expect(
      screen.getByText(/may already exist. Choose Use existing/)
    ).toBeTruthy();
    expect(screen.queryByText("Duplicate")).toBeNull();
  });

  it("renders selected categories with Shelf's colored category badge", () => {
    const { container } = renderPanel({
      categoryId: "category-1",
      category: "Electronics",
    });

    const categoryBadge = container.querySelector('[style*="#2878b833"]');
    expect(categoryBadge).toHaveTextContent("Electronics");
    expect(screen.getByLabelText("Category for Arduino Nano")).toBeTruthy();
  });

  it("does not label a possible-duplicate action without a Shelf candidate", () => {
    renderPanel({ action: "POSSIBLE_DUPLICATE", matchCandidates: [] });

    expect(screen.queryByText("Possible match")).toBeNull();
    expect(screen.queryByText("Possible match")).toBeNull();
  });

  it("renders the twelve-product review sample as twelve compact rows", () => {
    const productNames = [
      "TinkerKit boards",
      "Button Module",
      "Relay Module",
      "Relay Module",
      "LED Module",
      "Joystick",
      "Potentiometer",
      "Linear Potentiometer",
      "2/3 Axis Accelerometer",
      "RobotDyn 1 Relay 5V",
      "TinkerKit Sensor Shield",
      "Rotary encoder / potentiometer",
    ];
    const rows = productNames.map((title, index) => ({
      rowNumber: index + 1,
      title,
      action: "NEEDS_REVIEW",
      assetId: null,
      categoryId: null,
      locationId: null,
      currentQuantity: null,
      currentCategoryId: null,
      currentLocationId: null,
      quantity: index < 3 ? index + 5 : 1,
      receivedQuantity: null,
      type: index === 0 || index === 8 ? "INDIVIDUAL" : "QUANTITY_TRACKED",
      category: "Electronics",
      reason: "Awaiting staff review",
    }));

    renderPanel({}, true, { rows } as Partial<StaffImportProposal>);

    expect(screen.getAllByRole("row")).toHaveLength(13);
    expect(screen.getByText("12 products ready for review")).toBeTruthy();
    expect(screen.getAllByText("Relay Module")).toHaveLength(2);
    productNames
      .filter((title) => title !== "Relay Module")
      .forEach((title) => expect(screen.getByText(title)).toBeTruthy());
    expect(screen.getByRole("columnheader", { name: "Status" })).toBeTruthy();
    screen
      .getAllByText("Awaiting staff review")
      .forEach((reason) => expect(reason).not.toBeVisible());
  });

  it("reveals source and confidence evidence only when Details is expanded", () => {
    renderPanel({
      sourceEvidence: [
        {
          sourceRef: "page-1-line-1",
          page: 1,
          text: "Private source excerpt for Arduino Nano",
        },
      ],
      categoryConfidence: "High",
      categoryReason: "The name identifies a development board.",
      enrichmentConfidence: 0.91,
    });

    expect(
      screen.getByText("Private source excerpt for Arduino Nano")
    ).not.toBeVisible();
    fireEvent.click(screen.getByText("Details"));
    expect(
      screen.getByText("Private source excerpt for Arduino Nano")
    ).toBeTruthy();
    expect(
      screen.getByText(/The name identifies a development board\./)
    ).toBeVisible();
  });

  it("keeps the document description and hides images from an earlier draft", () => {
    renderPanel({
      assetModelDescription:
        "A compact microcontroller board for electronics prototyping.",
      assetModelDescriptionSource: "GENERATED",
      productImageProposal: {
        status: "IMAGE_FOUND",
        mimeType: "image/webp",
        imageId: `ioio-import-${"a".repeat(64)}`,
        sourceName: "Arduino Nano board",
        sourceUrl: "https://openverse.org/image/1",
        license: "cc0",
        autoAccepted: true,
      },
    });

    expect(screen.queryByText(/AssetModel description:/)).not.toBeVisible();
    expect(
      screen.queryByRole("img", { name: "Proposed: Arduino Nano" })
    ).toBeNull();
    fireEvent.click(screen.getByText("Details"));
    expect(
      screen.getByText(
        /A compact microcontroller board for electronics prototyping\./
      )
    ).toBeVisible();
    expect(
      screen.queryByRole("img", { name: "Suggested product for Arduino Nano" })
    ).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByLabelText("Description")).toHaveValue(
      "A compact microcontroller board for electronics prototyping."
    );
    expect(
      screen.queryByRole("checkbox", {
        name: "Use this image for the Shelf product",
      })
    ).toBeNull();
    expect(screen.queryByLabelText("Replace image")).toBeNull();
  });

  it("keeps Needs review rows out of the Apply set", () => {
    renderPanel({
      action: "NEEDS_REVIEW",
      categoryId: null,
      categoryResolution: "NEW_PROPOSED",
      proposedCategoryName: "Electronics",
    });

    const checkbox = screen.getByLabelText("Approve Arduino Nano for import");
    expect(checkbox).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "Ignore selected" })
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Apply approved changes" })
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeEnabled();
  });

  it("submits Cancel through the existing import action", async () => {
    const cancelAction = vi.fn(() =>
      Promise.resolve({ error: null, kind: "import-cancelled" })
    );
    renderPanel({ action: "NEEDS_REVIEW" }, true, {}, cancelAction);

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(cancelAction).toHaveBeenCalledOnce());
  });

  it("approves one selected row and submits only that row for Apply", async () => {
    const rows = Array.from({ length: 20 }, (_, index) => ({
      rowNumber: index + 1,
      title:
        index === 0 ? "Seeed Studio XIAO ESP32-S3 Sense" : `Item ${index + 1}`,
      action: "CREATE",
      assetId: null,
      categoryId: "category-1",
      locationId: null,
      currentQuantity: null,
      currentCategoryId: null,
      currentLocationId: null,
      quantity: index + 1,
      receivedQuantity: index + 1,
      type: "QUANTITY_TRACKED",
      reason: "New item",
    }));
    let submittedDecisions: Array<{ rowNumber: number; decision: string }> = [];
    const action = vi.fn(async ({ request }: { request: Request }) => {
      const form = await request.formData();
      if (form.get("intent") === "save-draft") {
        return {
          error: null,
          kind: "import-draft-saved",
          operationId: "operation-1",
        };
      }
      submittedDecisions = JSON.parse(
        String(form.get("reviewDecisions"))
      ) as typeof submittedDecisions;
      return {
        error: null,
        kind: "import-in-progress",
        operationId: "operation-1",
      };
    });
    renderPanel({}, true, { rows } as Partial<StaffImportProposal>, action);

    expect(screen.getByText("20 products ready for review")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Apply approved changes" })
    ).toBeDisabled();
    fireEvent.click(
      screen.getByLabelText(
        "Approve Seeed Studio XIAO ESP32-S3 Sense for import"
      )
    );
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Apply approved changes" })
      ).toBeEnabled();
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Apply approved changes" })
    );

    await waitFor(() => expect(action).toHaveBeenCalledTimes(2));
    expect(
      submittedDecisions.filter(({ decision }) => decision === "APPROVE")
    ).toMatchObject([{ rowNumber: 1, decision: "APPROVE", quantity: 1 }]);
  });

  it("approves rows directly through their checkboxes", async () => {
    const rows = Array.from({ length: 6 }, (_, index) => ({
      rowNumber: index + 1,
      title: "Item " + (index + 1),
      action: "CREATE",
      assetId: null,
      categoryId: "category-1",
      locationId: null,
      currentQuantity: null,
      currentCategoryId: null,
      currentLocationId: null,
      quantity: index + 1,
      receivedQuantity: index + 1,
      type: "QUANTITY_TRACKED",
      reason: "New item",
    }));
    const saveAction = vi.fn(() =>
      Promise.resolve({
        error: null,
        kind: "import-draft-saved",
        operationId: "operation-1",
      })
    );
    renderPanel({}, true, { rows } as Partial<StaffImportProposal>, saveAction);

    for (let index = 1; index <= 5; index++) {
      fireEvent.click(
        screen.getByLabelText("Approve Item " + index + " for import")
      );
    }

    expect(screen.queryByText(/products ready for review ·/)).toBeNull();
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Apply approved changes" })
      ).toBeEnabled();
    });
  });
  it("automatically saves edited review choices without applying inventory", async () => {
    let savedDecisions: Array<Record<string, unknown>> = [];
    const saveAction = vi.fn(async ({ request }: { request: Request }) => {
      const form = await request.formData();
      savedDecisions = JSON.parse(String(form.get("reviewDecisions"))) as Array<
        Record<string, unknown>
      >;
      return {
        error: null,
        kind: "import-draft-saved",
        operationId: "operation-1",
      };
    });
    renderPanel(
      { locationId: null },
      true,
      {
        locationOptions: [
          {
            id: "location-1",
            name: "Shelf B3",
            pathLabel: "Storage / Section B / Shelf B3",
            operational: false,
            currentUnits: 2,
            parentId: "section-b",
          },
        ],
      },
      saveAction
    );

    fireEvent.change(screen.getByLabelText("Category for Arduino Nano"), {
      target: { value: "category-1" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Location for Arduino Nano" })
    );
    fireEvent.click(
      screen.getByRole("option", { name: "Storage / Section B / Shelf B3" })
    );
    fireEvent.click(screen.getByLabelText("Approve Arduino Nano for import"));
    expect(screen.queryByRole("button", { name: "Save for later" })).toBeNull();

    await waitFor(() => expect(saveAction).toHaveBeenCalledOnce());
    expect(
      screen.getByText(/Draft · Review edits save automatically/)
    ).toBeTruthy();
    expect(savedDecisions[0]).toMatchObject({
      decision: "APPROVE",
      categoryId: "category-1",
      locationId: "location-1",
    });
    expect(screen.queryByText(/Import finished/)).toBeNull();
  });

  it("previews the complete import before confirming a reversal", async () => {
    const submit = vi.fn(async ({ request }: { request: Request }) => {
      const form = await request.formData();
      const confirmed = form.get("intent") === "undo-import";
      if (confirmed) expect(form.get("confirmation")).toBe("reviewed-plan");
      return {
        error: null,
        kind: confirmed ? "import-undo-result" : "import-undo-preview",
        preview: {
          alreadyReverted: confirmed,
          conflicts: [],
          confirmation: confirmed ? null : "reviewed-plan",
          changes: [
            {
              kind: "quantity",
              assetId: "asset-1",
              title: "Arduino Nano",
              from: 6,
              to: 4,
            },
          ],
        },
      };
    });
    renderPanel(
      {},
      true,
      {
        appliedRowNumbers: [1],
      },
      submit
    );
    const history = screen.getByRole("region", { name: "Implemented (1)" });
    expect(within(history).getByText("Arduino Nano")).toBeInTheDocument();
    expect(within(history).queryByRole("checkbox")).toBeNull();
    fireEvent.click(
      within(history).getByRole("button", { name: /Undo import/iu })
    );
    const dialog = await screen.findByRole("alertdialog", {
      name: "Undo import",
    });
    expect(
      await within(dialog).findByText("Restore Arduino Nano from 6 to 4 units")
    ).toBeInTheDocument();
    expect(submit).toHaveBeenCalledTimes(1);
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Confirm undo" })
    );
    expect(
      await within(dialog).findByText("Import reverted.")
    ).toBeInTheDocument();
    expect(submit).toHaveBeenCalledTimes(2);
  });

  it.each([false, true])(
    "applies the final Ready row with current approval and no image (restored approval: %s)",
    async (restoredApproval) => {
      const rows: StaffImportProposal["rows"] = Array.from(
        { length: 45 },
        (_, index) => ({
          rowNumber: index + 1,
          title: index === 44 ? "Push buttons" : `A3 item ${index + 1}`,
          category: "Electronics",
          categoryId: "category-1",
          location: "IOIO Lab - B477 · Section A · Shelf A3 · Container A3-10",
          locationLabel:
            "IOIO Lab - B477 · Section A · Shelf A3 · Container A3-10",
          locationId: "bin-A3-10",
          locationResolution: "MATCH",
          sourceRoom: "B477",
          sourceStorageLocation: "A3-10",
          roomLocationId: "room-b477",
          quantity: 25,
          receivedQuantity: 25,
          type: "QUANTITY_TRACKED",
          action: "CREATE",
          assetId: null,
          currentQuantity: null,
          currentCategoryId: null,
          currentLocationId: null,
          reason: "Inventory",
        })
      );
      const proposal = {
        version: 1,
        operationId: "operation-1",
        organizationId: "org-1",
        proposalHash: "hash",
        source: {
          filename: "IOIO_Lab_B477_A3_Claude_Import.pdf",
          size: 100,
          sha256: "a".repeat(64),
        },
        rows,
        counts: {},
        createdAt: new Date().toISOString(),
        categoryOptions: [{ id: "category-1", name: "Electronics" }],
        locationOptions: [
          {
            id: "bin-A3-10",
            name: "Container A3-10",
            parentId: "shelf-A3",
            pathLabel: rows[44].locationLabel,
            operational: false,
            currentUnits: 0,
          },
        ],
        appliedRowNumbers: Array.from({ length: 44 }, (_, index) => index + 1),
        reviewClosed: true,
        savedReviewDecisions: restoredApproval
          ? [
              {
                rowNumber: 45,
                decision: "APPROVE",
                title: "Push buttons",
                quantity: 37,
                categoryId: "category-1",
                locationId: "bin-A3-10",
                type: "QUANTITY_TRACKED",
                productChoice: "NEW",
              },
            ]
          : [],
      } as StaffImportProposal;
      // why: emulate the action response while exercising real UI eligibility and form payload.
      const action = vi.fn(async ({ request }: { request: Request }) => {
        const form = await request.formData();
        if (form.get("intent") === "save-draft")
          return {
            error: null,
            kind: "import-draft-saved",
            operationId: "operation-1",
          };
        expect(
          JSON.parse(String(form.get("reviewDecisions")))[44]
        ).toMatchObject({
          rowNumber: 45,
          decision: "APPROVE",
          categoryId: "category-1",
          locationId: "bin-A3-10",
          quantity: 37,
        });
        return {
          error: null,
          kind: "import-complete",
          proposal: {
            ...proposal,
            appliedRowNumbers: rows.map((row) => row.rowNumber),
          },
          result: {
            operationId: "operation-1",
            persistenceVerified: true,
            appliedRowCount: 1,
            createdIds: ["push-buttons"],
            updatedIds: [],
            reusedIds: [],
            failedRows: [],
            conflictRows: [],
            remainingRows: 0,
            succeededRows: 1,
          },
        };
      });
      renderPanel({}, true, proposal, action);
      expect(
        screen.getByRole("region", { name: "Pending review (1)" })
      ).toBeInTheDocument();
      expect(
        screen.getByRole("region", { name: "Implemented (44)" })
      ).toBeInTheDocument();
      expect(
        screen.queryByText("Review closed. Applied rows appear below.")
      ).toBeNull();
      const apply = screen.getByRole("button", {
        name: "Apply approved changes",
      });
      if (restoredApproval) expect(apply).toBeEnabled();
      else expect(apply).toBeDisabled();
      expect(
        screen.getByLabelText("Location for Push buttons")
      ).toHaveTextContent("Container A3-10");
      if (!restoredApproval) {
        fireEvent.change(screen.getByLabelText("Quantity for Push buttons"), {
          target: { value: "37" },
        });
        fireEvent.click(
          screen.getByLabelText("Approve Push buttons for import")
        );
      }
      expect(
        within(
          screen.getByRole("region", { name: "Pending review (1)" })
        ).getByText("1 approved")
      ).toBeInTheDocument();
      expect(screen.getByLabelText("Quantity for Push buttons")).toHaveValue(
        37
      );
      expect(apply).toBeEnabled();
      fireEvent.click(apply);
      expect(
        await screen.findByText("Review closed. Applied rows appear below.")
      ).toBeInTheDocument();
      expect(screen.getByText("Applied 1 approved item.")).toBeInTheDocument();
      expect(screen.queryByRole("columnheader", { name: "Image" })).toBeNull();
      expect(screen.queryByRole("img", { name: /Shelf model:/ })).toBeNull();
      expect(
        screen.getByRole("region", { name: "Pending review (0)" })
      ).toBeInTheDocument();
      expect(
        screen.getByRole("region", { name: "Implemented (45)" })
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Apply approved changes" })
      ).toBeDisabled();
    }
  );

  it.each(["failedRows", "conflictRows"])(
    "shows why an approved row in %s was not created",
    async (failureKind) => {
      // why: emulate a canonical write failure at the action boundary; the review UI stays real.
      const action = vi.fn(async ({ request }: { request: Request }) => {
        const form = await request.formData();
        if (form.get("intent") === "save-draft")
          return {
            error: null,
            kind: "import-draft-saved",
            operationId: "operation-1",
          };
        return {
          error: null,
          kind: "import-partial",
          proposal: {
            version: 1,
            operationId: "operation-1",
            organizationId: "org-1",
            proposalHash: "hash",
            source: { filename: "A3.pdf", size: 100, sha256: "a".repeat(64) },
            rows: [
              {
                rowNumber: 1,
                title: "Push buttons",
                action: "CREATE",
                assetId: null,
                categoryId: "category-1",
                locationId: null,
                quantity: 25,
                receivedQuantity: 25,
                type: "QUANTITY_TRACKED",
                reason: "New item",
              },
            ],
            counts: {},
            createdAt: new Date().toISOString(),
            categoryOptions: [{ id: "category-1", name: "Electronics" }],
            locationOptions: [],
            appliedRowNumbers: [],
            reviewClosed: false,
          },
          result: {
            operationId: "operation-1",
            persistenceVerified: true,
            appliedRowCount: 1,
            createdIds: [],
            updatedIds: [],
            reusedIds: [],
            succeededRows: 0,
            remainingRows: 1,
            failedRows: [],
            conflictRows: [],
            [failureKind]: [
              {
                rowNumber: 1,
                reason: "Storage rejected the item; no creation was confirmed.",
              },
            ],
          },
        };
      });
      renderPanel({ title: "Push buttons" }, true, {}, action);
      fireEvent.click(screen.getByLabelText("Approve Push buttons for import"));
      fireEvent.click(
        screen.getByRole("button", { name: "Apply approved changes" })
      );
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Push buttons: Storage rejected the item; no creation was confirmed."
      );
      expect(
        screen.getByRole("region", { name: "Pending review (1)" })
      ).toBeInTheDocument();
      expect(
        screen.queryByText("Review closed. Applied rows appear below.")
      ).toBeNull();
    }
  );

  it("offers Edit and Remove for the final blocked row, persists removal and retains implemented history on reload", async () => {
    const reason =
      "An exact-title asset appeared after review. Re-review this row before applying it.";
    const rows: StaffImportProposal["rows"] = Array.from(
      { length: 45 },
      (_, index) => ({
        rowNumber: index + 1,
        title: index === 44 ? "Push buttons" : `A3 item ${index + 1}`,
        category: "Electronics",
        categoryId: "category-1",
        location: null,
        locationId: null,
        quantity: index === 44 ? null : 25,
        receivedQuantity: 25,
        type: "QUANTITY_TRACKED",
        action: "CREATE",
        assetId: null,
        currentQuantity: null,
        currentCategoryId: null,
        currentLocationId: null,
        reason: "Inventory",
        ...(index === 44 ? { applyBlockedReason: reason } : {}),
      })
    );
    let persisted: StaffImportProposal = {
      version: 1,
      operationId: "operation-1",
      organizationId: "org-1",
      proposalHash: "hash",
      source: {
        filename: "IOIO_Lab_B477_A3_Claude_Import.pdf",
        size: 100,
        sha256: "a".repeat(64),
      },
      rows,
      counts: {
        CREATE: 45,
        INCREASE_QUANTITY: 0,
        NO_CHANGE: 0,
        POSSIBLE_DUPLICATE: 0,
        NEEDS_REVIEW: 0,
        IGNORE: 0,
        UPDATE_QUANTITY: 0,
        UPDATE_LOCATION: 0,
        UPDATE_CATEGORY: 0,
        AMBIGUOUS: 0,
        REJECT: 0,
      },
      createdAt: new Date().toISOString(),
      categoryOptions: [{ id: "category-1", name: "Electronics" }],
      locationOptions: [],
      appliedRowNumbers: Array.from({ length: 44 }, (_, index) => index + 1),
      ignoredRowNumbers: [],
      reviewClosed: false,
    };
    // why: emulate persistence at the action boundary without invoking inventory writes.
    const action = vi.fn(async ({ request }: { request: Request }) => {
      const form = await request.formData();
      if (form.get("intent") === "save-draft")
        return {
          error: null,
          kind: "import-draft-saved",
          operationId: "operation-1",
        };
      expect(Object.fromEntries(form)).toMatchObject({
        intent: "skip-row",
        operationId: "operation-1",
        proposalHash: "hash",
        rowNumber: "45",
      });
      persisted = {
        ...persisted,
        ignoredRowNumbers: [45],
        savedReviewDecisions: [{ rowNumber: 45, decision: "IGNORE" }],
        reviewClosed: true,
      };
      return {
        error: null,
        kind: "import-row-skipped",
        proposal: persisted,
        rowNumber: 45,
      };
    });
    const view = renderPanel({}, true, persisted, action);
    expect(screen.getByText(reason)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Apply approved changes" })
    ).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(
      screen.getByRole("group", { name: "Edit Push buttons" })
    ).toBeInTheDocument();
    const remove = screen.getByRole("button", {
      name: "Remove Push buttons from draft",
    });
    expect(remove).toBeEnabled();
    fireEvent.click(remove);
    expect(
      await screen.findByText(
        "Removed Push buttons from this draft. Existing Shelf assets were not changed."
      )
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("region", { name: "Pending review (0)" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Implemented (44)" })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Remove Push buttons from draft" })
    ).toBeNull();
    expect(
      screen.getByText("Review closed. Applied rows appear below.")
    ).toBeInTheDocument();
    view.unmount();
    renderPanel({}, true, persisted, action);
    expect(
      screen.getByRole("region", { name: "Pending review (0)" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Implemented (44)" })
    ).toBeInTheDocument();
    expect(screen.getByText("1 row removed from draft")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Remove Push buttons from draft" })
    ).toBeNull();
  });

  it("shows the exact missing source bin and blocks unassigned Apply", () => {
    renderPanel({
      title: "Push buttons",
      sourceStorageLocation: "A3-10",
      sourceRoom: "B477",
      locationId: null,
      locationResolution: "UNMATCHED",
    });
    expect(screen.getByText(/Location A3-10 not found/)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Apply approved changes" })
    ).toBeDisabled();
  });

  it("keeps previously ignored rows out of Apply", () => {
    renderPanel({}, true, {
      ignoredRowNumbers: [1],
      savedReviewDecisions: [{ rowNumber: 1, decision: "IGNORE" }],
    });

    expect(
      screen.getByRole("region", { name: "Pending review (0)" })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("checkbox", {
        name: "Approve Arduino Nano for import",
      })
    ).toBeNull();
    expect(
      screen.getByText("Review closed. Applied rows appear below.")
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Apply approved changes" })
    ).toBeDisabled();
  });
});

it("edits location inline using full organization paths without submitting", () => {
  const action = vi.fn(); // why: observe the external route submission boundary.
  renderPanel(
    { locationId: "a", locationLabel: "Storage / Section A / Container 1" },
    true,
    {
      locationOptions: [
        {
          id: "a",
          name: "Container 1",
          pathLabel: "Storage / Section A / Container 1",
          parentId: null,
        },
        {
          id: "b",
          name: "Container 1",
          pathLabel: "Storage / Section B / Container 1",
          parentId: null,
        },
      ],
    } as never,
    action
  );
  const selector = screen.getByRole("button", {
    name: "Location for Arduino Nano",
  });
  expect(selector).toHaveTextContent("Storage / Section A / Container 1");
  fireEvent.click(selector);
  const search = screen.getByRole("searchbox", {
    name: "Search locations for Arduino Nano",
  });
  fireEvent.change(search, { target: { value: "section b" } });
  fireEvent.click(
    screen.getByRole("option", {
      name: "Storage / Section B / Container 1",
    })
  );
  expect(selector).toHaveTextContent("Storage / Section B / Container 1");
  expect(
    screen.getByRole("combobox", { name: "Category for Arduino Nano" })
  ).toBeInTheDocument();
  expect(action).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  expect(selector).toBeInTheDocument();
});
it("offers Choose location for unresolved rows", () => {
  renderPanel({ locationId: null });
  const picker = screen.getByRole("button", {
    name: "Location for Arduino Nano",
  });
  expect(picker).toHaveTextContent("Choose location");
  fireEvent.click(picker);
  expect(
    screen.getByRole("option", { name: "Choose location" })
  ).toBeInTheDocument();
});

it("shows a weak existing location suggestion in the inline picker", () => {
  renderPanel(
    {
      locationId: null,
      locationLabel: "Unassigned",
      suggestedLocationId: "location-1",
      locationSuggestionConfidence: 0.4,
      locationSuggestionStatus: "WEAK_SUGGESTION",
    },
    true,
    {
      locationOptions: [
        {
          id: "location-1",
          name: "Cable Drawer",
          pathLabel: "Lab · Cable Drawer",
          operational: false,
          currentUnits: 0,
          parentId: null,
        },
      ],
    }
  );

  const picker = screen.getByRole("button", {
    name: "Location for Arduino Nano",
  });
  expect(picker).toHaveTextContent("Choose location");
  fireEvent.click(picker);
  expect(screen.getByText("Suggested", { selector: "p" })).toBeTruthy();
  expect(
    screen.getByRole("option", { name: "Lab · Cable Drawer" })
  ).toBeTruthy();
});

it.each([
  ["storage", "Storage Room - B442 / Section B / Shelf B3"],
  ["section b", "Storage Room - B442 / Section B / Shelf B3"],
  ["b3", "Storage Room - B442 / Section B / Shelf B3"],
  [
    "container b3",
    "Storage Room - B442 / Section B / Shelf B3 / Container B3-1",
  ],
  ["soldering", "Soldering Room - B443 / Shelf S2"],
])("finds locations by hierarchy text: %s", (query, pathLabel) => {
  renderPanel({ locationId: null }, true, {
    locationOptions: [
      {
        id: "location-b3",
        name: "Shelf B3",
        pathLabel: "Storage Room - B442 / Section B / Shelf B3",
        operational: false,
        currentUnits: 2,
        parentId: "section-b",
      },
      {
        id: "location-container-b3-1",
        name: "Container B3-1",
        pathLabel:
          "Storage Room - B442 / Section B / Shelf B3 / Container B3-1",
        operational: false,
        currentUnits: 2,
        parentId: "location-b3",
      },
      {
        id: "location-soldering",
        name: "Shelf S2",
        pathLabel: "Soldering Room - B443 / Shelf S2",
        operational: false,
        currentUnits: 2,
        parentId: "soldering-room",
      },
    ],
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Location for Arduino Nano" })
  );
  fireEvent.change(
    screen.getByRole("searchbox", {
      name: "Search locations for Arduino Nano",
    }),
    { target: { value: query } }
  );

  expect(screen.getByRole("option", { name: pathLabel })).toBeInTheDocument();
});
