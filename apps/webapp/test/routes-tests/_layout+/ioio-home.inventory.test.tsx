import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRoutesStub } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createLoaderArgs } from "@mocks/remix";
import { StudentCheckoutProvider } from "~/components/ioio-student/checkout-context";
import { STUDENT_INVENTORY_VIEW_STORAGE_KEY } from "~/components/ioio-student/student-ui";
import type {
  StudentAsset,
  StudentCategory,
  StudentLocation,
} from "~/modules/ioio-student/service.server";
import IoioHome, { loader as homeLoader } from "~/routes/_layout+/ioio._index";

const mocks = vi.hoisted(() => ({
  db: {
    ioioWriteOperation: { findMany: vi.fn() },
    teamMember: { findMany: vi.fn() },
  },
  requireStudentRead: vi.fn(),
  getStudentAssets: vi.fn(),
  getStudentCategories: vi.fn(),
  getStudentLocations: vi.fn(),
  resolveAssetImagesForPresentation: vi.fn(),
}));

// why: isolate database and student inventory services while verifying that
// Home uses the existing organization-scoped inventory query and filters.
vi.mock("~/database/db.server", () => ({ db: mocks.db }));
vi.mock("~/modules/ioio-student/route.server", () => ({
  requireStudentRead: mocks.requireStudentRead,
}));
vi.mock("~/modules/ioio-student/service.server", () => ({
  getStudentAssets: mocks.getStudentAssets,
  getStudentCategories: mocks.getStudentCategories,
  getStudentLocations: mocks.getStudentLocations,
}));
vi.mock("~/modules/asset/service.server", () => ({
  resolveAssetImagesForPresentation: mocks.resolveAssetImagesForPresentation,
}));
vi.mock("~/modules/ioio-student/load-diagnostics.server", () => ({
  logIoioStudentLoadFailure: vi.fn(),
  logIoioStudentLoadStage: vi.fn(),
  withIoioStudentLoadStage: vi.fn(
    (_stage: string, _diagnostic: boolean, operation: () => unknown) =>
      operation()
  ),
}));
// why: camera APIs are unavailable in happy-dom; the rendered button still
// exposes the audience passed to the existing scanner component.
vi.mock("~/components/ioio/inventory-qr-scanner", () => ({
  InventoryQrScanner: ({
    audience,
    buttonClassName,
    buttonLabel,
    showIcon,
  }: {
    audience: string;
    buttonClassName?: string;
    buttonLabel: string;
    showIcon: boolean;
  }) => (
    <button
      type="button"
      data-testid="inventory-qr-scanner"
      data-audience={audience}
      data-show-icon={showIcon}
      className={buttonClassName}
    >
      {showIcon ? <svg data-testid="inventory-qr-icon" /> : null}
      {buttonLabel}
    </button>
  ),
}));

const category: StudentCategory = {
  id: "category-electronics",
  name: "Electronics",
  color: "#d33",
};

const locations: StudentLocation[] = [
  {
    id: "lab",
    name: "IOIO Lab",
    parentId: null,
    imageUrl: null,
    thumbnailUrl: null,
    assetCount: 1,
    children: [
      {
        id: "electronics-bay",
        name: "Electronics Bay",
        parentId: "lab",
        imageUrl: null,
        thumbnailUrl: null,
        assetCount: 1,
        children: [],
      },
    ],
  },
  {
    id: "storage-room",
    name: "Storage Room",
    parentId: null,
    imageUrl: null,
    thumbnailUrl: null,
    assetCount: 0,
    children: [],
  },
  {
    id: "soldering-room",
    name: "Soldering Room",
    parentId: null,
    imageUrl: null,
    thumbnailUrl: null,
    assetCount: 0,
    children: [],
  },
];

function makeStudentAsset(overrides: Partial<StudentAsset> = {}): StudentAsset {
  return {
    id: "arduino-nano",
    title: "Arduino Nano",
    description: "A small development board",
    mainImage: null,
    mainImageExpiration: null,
    thumbnailImage: null,
    assetModel: null,
    status: "AVAILABLE",
    type: "QUANTITY_TRACKED",
    quantity: 8,
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    assetModelId: null,
    availableQuantity: 5,
    availableToBook: true,
    sequentialId: null,
    category,
    locations: [
      { id: "electronics-bay", name: "Electronics Bay", quantity: 8 },
    ],
    kits: [],
    qrIds: [],
    ...overrides,
  };
}

const homeData = {
  assets: [makeStudentAsset()],
  categories: [category],
  locations,
  query: "",
  categoryId: null,
  itemType: null,
  locationId: null,
  hasSearchOrFilters: false,
  readyForPickup: [],
  preparing: [],
  returnSubmitted: false,
};

function renderHome(
  overrides: Omit<Partial<typeof homeData>, "locationId"> & {
    locationId?: string | null;
  } = {},
  initialEntry = "/ioio"
) {
  const Stub = createRoutesStub([
    {
      path: "/ioio",
      loader: () => ({ ...homeData, ...overrides }),
      Component: () => (
        <StudentCheckoutProvider>
          <IoioHome />
        </StudentCheckoutProvider>
      ),
      HydrateFallback: () => null,
    },
  ]);
  return render(<Stub initialEntries={[initialEntry]} />);
}

describe("IOIO student Home inventory", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.removeItem(STUDENT_INVENTORY_VIEW_STORAGE_KEY);
    mocks.requireStudentRead.mockResolvedValue({
      userId: "student-1",
      organizationId: "team-1",
      role: "SELF_SERVICE",
    });
    mocks.getStudentAssets.mockResolvedValue([makeStudentAsset()]);
    mocks.getStudentCategories.mockResolvedValue([category]);
    mocks.getStudentLocations.mockResolvedValue(locations);
    mocks.db.ioioWriteOperation.findMany.mockResolvedValue([]);
    mocks.db.teamMember.findMany.mockResolvedValue([]);
    mocks.resolveAssetImagesForPresentation.mockImplementation(
      (assets: unknown[]) => assets
    );
  });

  it("orders the pinned kits first on the default catalogue without injecting them into filters", async () => {
    mocks.getStudentAssets.mockResolvedValue([
      makeStudentAsset({ id: "battery", title: "AA Batteries" }),
      makeStudentAsset({
        id: "breadboard-unit",
        title: "Unit #01",
        type: "INDIVIDUAL",
        availableToBook: false,
        category: null,
        assetModelId: "breadboard-model",
        assetModel: {
          id: "breadboard-model",
          name: "Breadboard Kit",
          image: null,
          thumbnailImage: null,
          importIdentityKey:
            "ioio-import:v1:4054afd1553e95a49b6e5425b08b397f1ec86e3391adb87691dd513fe62a9b02",
        },
      }),
      makeStudentAsset({
        id: "breadboard-unit-2",
        title: "Unit #02",
        type: "INDIVIDUAL",
        availableToBook: false,
        category: null,
        assetModelId: "breadboard-model",
        assetModel: {
          id: "breadboard-model",
          name: "Breadboard Kit",
          image: null,
          thumbnailImage: null,
          importIdentityKey:
            "ioio-import:v1:4054afd1553e95a49b6e5425b08b397f1ec86e3391adb87691dd513fe62a9b02",
        },
      }),
      makeStudentAsset({ id: "arduino", title: "Arduino Nano 33 BLE Sense" }),
      makeStudentAsset({
        id: "grove-unit",
        title: "Unit #02",
        type: "INDIVIDUAL",
        category: null,
        assetModelId: "grove-model",
        assetModel: {
          id: "grove-model",
          name: "Grove Kit",
          image: null,
          thumbnailImage: null,
          importIdentityKey:
            "ioio-import:v1:62d4ff795b61f25f77913ce29782856d735a8a2feacdf06ab9d9f3be884c39a6",
        },
      }),
    ]);
    const args = (url: string) =>
      createLoaderArgs({
        context: { getSession: () => ({ userId: "student-1" }) } as never,
        request: new Request(url),
      });

    const defaultResult = await homeLoader(args("http://localhost/ioio"));
    if (!("data" in defaultResult))
      throw new Error("Expected Home loader data");
    expect(defaultResult.data.assets.map(({ title }) => title)).toEqual([
      "Breadboard Kit",
      "Grove Kit",
      "Arduino Nano 33 BLE Sense",
      "AA Batteries",
    ]);
    expect(
      defaultResult.data.assets.filter(
        ({ title }) => title === "Breadboard Kit"
      )
    ).toHaveLength(1);
    expect(defaultResult.data.assets[0]?.availableToBook).toBe(false);

    const filteredResult = await homeLoader(
      args("http://localhost/ioio?category=category-electronics")
    );
    if (!("data" in filteredResult))
      throw new Error("Expected Home loader data");
    expect(filteredResult.data.assets.map(({ id }) => id)).toEqual([
      "arduino",
      "battery",
    ]);
  });

  it("keeps explicit search result order ahead of catalogue recommendations", async () => {
    mocks.getStudentAssets.mockResolvedValue([
      makeStudentAsset({ id: "battery", title: "Battery pack" }),
      makeStudentAsset({ id: "breadboard", title: "Breadboard Kit" }),
    ]);
    const result = await homeLoader(
      createLoaderArgs({
        context: { getSession: () => ({ userId: "student-1" }) } as never,
        request: new Request("http://localhost/ioio?q=battery"),
      })
    );

    if (!("data" in result)) throw new Error("Expected Home loader data");
    expect(result.data.assets.map(({ id }) => id)).toEqual([
      "battery",
      "breadboard",
    ]);
  });

  it("shows inventory cards, search, and the existing student filters on Home", async () => {
    const user = userEvent.setup();
    renderHome();

    expect(
      await screen.findByRole("heading", { name: "Explore inventory" })
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Arduino Nano" })).toHaveAttribute(
      "href",
      "/ioio/browse/arduino-nano"
    );
    const grid = screen
      .getByRole("link", { name: "Arduino Nano" })
      .closest("article")?.parentElement;
    expect(grid).toHaveClass(
      "grid-cols-1",
      "sm:grid-cols-2",
      "lg:grid-cols-3",
      "xl:grid-cols-4"
    );
    expect(grid?.className).not.toContain("grid-cols-5");
    expect(grid?.className).not.toContain("grid-cols-6");
    expect(screen.getByText("5 ready to borrow")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Add to borrow list" })
    ).toBeInTheDocument();

    const search = screen.getByRole("textbox", { name: "Search inventory" });
    expect(search.closest("form")).toHaveAttribute("action", "/ioio");
    expect(search).toHaveAttribute(
      "placeholder",
      "Search by item name or description"
    );
    await user.click(screen.getByRole("button", { name: "Filters" }));
    const filterPanel = screen.getByRole("dialog");
    expect(screen.getByLabelText("Category")).toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: "All categories" })
    ).toBeInTheDocument();
    expect(screen.getByText("Item type")).toBeInTheDocument();
    expect(screen.getByText("All items")).toBeInTheDocument();
    expect(screen.getByText("Normal items")).toBeInTheDocument();
    expect(screen.getByText("Kits")).toBeInTheDocument();
    expect(screen.getByText("Lab area")).toBeInTheDocument();
    expect(screen.getByText("All areas")).toBeInTheDocument();
    expect(screen.getByText("IOIO Lab")).toBeInTheDocument();
    expect(screen.getByText("Storage Room")).toBeInTheDocument();
    expect(screen.getByText("Soldering Room")).toBeInTheDocument();
    expect(within(filterPanel).queryByText("Electronics Bay")).toBeNull();
    expect(screen.queryByText("Availability")).toBeNull();
    expect(screen.queryByText("Any availability")).toBeNull();
    expect(screen.queryByText("Ready to borrow")).toBeNull();
    expect(screen.queryByText("Not ready to borrow")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Apply filters" })
    ).toBeInTheDocument();
  });

  it("remembers List view and keeps varied equipment details and actions visible", async () => {
    const user = userEvent.setup();
    const longName =
      "Portable digital oscilloscope with 4 channels, probes, carrying case, and USB accessories";
    const assets = [
      makeStudentAsset({
        id: "camera-with-image",
        title: "Camera",
        mainImage: "https://images.example.test/camera.jpg",
        availableQuantity: 3,
      }),
      makeStudentAsset({
        id: "long-name",
        title: longName,
        category: {
          id: "category-electronics",
          name: "Electronics",
          color: "#d33",
        },
        availableQuantity: 0,
      }),
      makeStudentAsset({
        id: "lab-only",
        title: "Lab only thermal camera",
        availableToBook: false,
        availableQuantity: null,
      }),
    ];
    window.localStorage.setItem(STUDENT_INVENTORY_VIEW_STORAGE_KEY, "list");
    renderHome({ assets });

    const list = await screen.findByRole("list", { name: "Equipment list" });
    expect(screen.getByRole("button", { name: "List view" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(within(rows[0]).getByAltText("Image of Camera")).toBeInTheDocument();
    expect(within(rows[0]).getByText("3 ready to borrow")).toBeInTheDocument();
    expect(
      within(rows[1]).getByRole("link", { name: longName })
    ).toBeInTheDocument();
    expect(within(rows[1]).getByText("Electronics")).toBeInTheDocument();
    expect(
      within(rows[1]).getByText("Unavailable to borrow")
    ).toBeInTheDocument();
    expect(within(rows[2]).getByText("Lab use only")).toBeInTheDocument();
    expect(
      within(rows[0]).getByRole("button", { name: "Add to borrow list" })
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Grid view" }));
    expect(
      await screen.findByRole("list", { name: "Equipment grid" })
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Grid view" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(
      window.localStorage.getItem(STUDENT_INVENTORY_VIEW_STORAGE_KEY)
    ).toBe("grid");
  });

  it("orders search, scanner, and filters together and removes the Ask IOIO section", async () => {
    renderHome();

    const searchInput = await screen.findByRole("textbox", {
      name: "Search inventory",
    });
    const searchButton = screen.getByRole("button", { name: "Search" });
    const scanner = await screen.findByRole("button", {
      name: "Scan QR",
    });
    const filters = await screen.findByRole("button", { name: "Filters" });
    const viewToggle = await screen.findByRole("group", {
      name: "Inventory view",
    });
    expect(scanner).toHaveAttribute("data-audience", "student");
    expect(scanner).toHaveClass(
      "min-h-11",
      "shrink-0",
      "flex-row",
      "whitespace-nowrap",
      "rounded-xl",
      "border-gray-300",
      "font-bold",
      "px-3"
    );
    expect(scanner).toHaveAttribute("data-show-icon", "false");
    expect(screen.queryByTestId("inventory-qr-icon")).toBeNull();
    expect(searchButton).toHaveClass("min-h-11");
    expect(filters).toHaveClass("min-h-11");
    expect(
      screen.getByRole("group", { name: "Inventory search and filters" })
    ).toBeInTheDocument();
    const controls = [
      searchInput,
      searchButton,
      scanner,
      within(viewToggle).getByRole("button", { name: "Grid view" }),
      filters,
    ];
    for (let index = 0; index < controls.length - 1; index += 1) {
      expect(
        controls[index].compareDocumentPosition(controls[index + 1]) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
    }
    expect(screen.getByTestId("inventory-controls-row")).toHaveClass(
      "flex",
      "flex-wrap",
      "items-center"
    );
    expect(screen.queryByText(/Ask IOIO/i)).toBeNull();
    expect(
      screen.queryByRole("button", { name: /edit|delete|archive/i })
    ).toBeNull();
  });

  it("shows an empty container's active location path and lets the user clear it", async () => {
    renderHome(
      {
        assets: [],
        locationId: "electronics-bay",
        hasSearchOrFilters: true,
      },
      "/ioio?location=electronics-bay"
    );
    expect(
      await screen.findByText("No equipment matches your search")
    ).toBeInTheDocument();
    const chip = screen.getByRole("link", {
      name: /Remove Location:.*Electronics Bay filter/,
    });
    expect(chip).toHaveAttribute("href", "/ioio");
    expect(
      screen.getByRole("link", { name: "Clear search and filters" })
    ).toHaveAttribute("href", "/ioio");
  });

  it("uses the requested query and validated filters in the student Shelf inventory read", async () => {
    const result = await homeLoader(
      createLoaderArgs({
        context: { getSession: () => ({ userId: "student-1" }) } as never,
        request: new Request(
          "http://localhost/ioio?q=Arduino&category=category-electronics&itemType=quantity&location=electronics-bay&availability=available"
        ),
      })
    );

    if (!("data" in result)) throw new Error("Expected Home loader data");
    expect(mocks.getStudentAssets).toHaveBeenCalledWith({
      organizationId: "team-1",
      query: "Arduino",
      categoryId: "category-electronics",
      locationId: "electronics-bay",
    });
    expect(result.data).toMatchObject({
      query: "Arduino",
      categoryId: "category-electronics",
      itemType: "quantity",
      locationId: "electronics-bay",
      assets: [{ id: "arduino-nano" }],
    });
    expect(result.data).not.toHaveProperty("availability");
  });

  it("rejects an unknown location instead of loading unfiltered inventory", async () => {
    await expect(
      homeLoader(
        createLoaderArgs({
          context: { getSession: () => ({ userId: "student-1" }) } as never,
          request: new Request("http://localhost/ioio?location=foreign-bin"),
        })
      )
    ).rejects.toMatchObject({ init: { status: 404 } });
    expect(mocks.getStudentAssets).not.toHaveBeenCalled();
  });

  it("retains an empty container as an active filter", async () => {
    mocks.getStudentAssets.mockResolvedValue([]);
    const result = await homeLoader(
      createLoaderArgs({
        context: { getSession: () => ({ userId: "student-1" }) } as never,
        request: new Request("http://localhost/ioio?location=electronics-bay"),
      })
    );
    if (!("data" in result)) throw new Error("Expected Home loader data");
    expect(result.data).toMatchObject({
      assets: [],
      locationId: "electronics-bay",
      hasSearchOrFilters: true,
    });
    expect(mocks.getStudentAssets).toHaveBeenCalledWith(
      expect.objectContaining({ locationId: "electronics-bay" })
    );
  });

  it("accepts a room-level location filter and combines it with category and item type", async () => {
    const result = await homeLoader(
      createLoaderArgs({
        context: { getSession: () => ({ userId: "student-1" }) } as never,
        request: new Request(
          "http://localhost/ioio?category=category-electronics&itemType=quantity&location=lab"
        ),
      })
    );

    if (!("data" in result)) throw new Error("Expected Home loader data");
    expect(mocks.getStudentAssets).toHaveBeenCalledWith({
      organizationId: "team-1",
      query: null,
      categoryId: "category-electronics",
      locationId: "lab",
    });
    expect(result.data).toMatchObject({
      categoryId: "category-electronics",
      itemType: "quantity",
      locationId: "lab",
      hasSearchOrFilters: true,
    });
  });
});
