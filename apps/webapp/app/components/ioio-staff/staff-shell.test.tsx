import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, MemoryRouter, RouterProvider } from "react-router";
import { beforeEach, describe, expect, it } from "vitest";
import type { StudentCheckoutItemDraft } from "~/components/ioio-student/checkout-context";
import { StudentCheckoutButton } from "~/components/ioio-student/student-ui";
import StaffShell, {
  DEFAULT_STAFF_NAVIGATION_ORDER,
  STAFF_LOAN_NAVIGATION,
  STAFF_NAVIGATION,
  getStaffMobileMoreItems,
  StaffNavigation,
} from "./staff-shell";

function renderStaffShell({
  initialEntry = "/home",
  userId = "staff-1",
  organizationId = "org-1",
  includeBorrowAction = false,
}: {
  initialEntry?: string;
  userId?: string;
  organizationId?: string;
  includeBorrowAction?: boolean;
} = {}) {
  const layoutData = {
    isIoioStaff: true,
    isIoioTA: false,
    labStatus: null,
    user: {
      id: userId,
      displayName: null,
      firstName: "Morgan",
      lastName: "Staff",
    },
    currentOrganizationId: organizationId,
  };
  const router = createMemoryRouter(
    [
      {
        id: "routes/_layout+/_layout",
        path: "/",
        Component: StaffShell,
        loader: () => layoutData,
        children: [
          { path: "home", Component: () => null },
          {
            path: "assets",
            Component: () =>
              includeBorrowAction ? (
                <StudentCheckoutButton asset={staffBorrowableItem} />
              ) : null,
          },
          {
            path: "ioio/checkout",
            Component: () => <p>Shared IOIO checkout route</p>,
          },
          { path: "settings", Component: () => null },
        ],
      },
    ],
    {
      initialEntries: [initialEntry],
      hydrationData: {
        loaderData: { "routes/_layout+/_layout": layoutData },
      },
    }
  );

  return render(<RouterProvider router={router} />);
}

const staffBorrowableItem: StudentCheckoutItemDraft = {
  id: "motor-1",
  title: "Motor",
  type: "QUANTITY_TRACKED",
  hasKitMembership: false,
  mainImage: null,
  thumbnailImage: null,
  quantity: 5,
  borrowQuantity: 1,
  assetModel: null,
  availableQuantity: 5,
  availableToBook: true,
  status: "AVAILABLE",
  maxBorrowDays: 45,
  requiresStaffPreparation: false,
  location: "Container A1-1",
  candidateAssetIds: ["motor-1"],
};

function navigationLabels(nav: HTMLElement) {
  return within(nav)
    .getAllByRole("link")
    .map((link) => link.textContent?.trim())
    .filter((label) => label && label !== "My Loans");
}

function renderNavigation(
  initialEntry: string,
  navigationOrder: readonly string[] = ["/bookings"]
) {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <StaffNavigation
        navigationOrder={navigationOrder}
        onReorder={() => undefined}
        canViewLabTasks
      />
    </MemoryRouter>
  );
}

function expectSelected(link: HTMLElement, selected: boolean) {
  if (selected) {
    expect(link).toHaveClass("bg-primary-50", "text-primary-800");
    expect(link).toHaveAttribute("aria-current", "page");
  } else {
    expect(link).not.toHaveClass("bg-red-50", "text-red-800");
    expect(link).not.toHaveAttribute("aria-current", "page");
  }
}

describe("IOIO staff Loans navigation active state", () => {
  it("builds More from the desktop navigation in its personalized order", () => {
    const expectedDestinations = DEFAULT_STAFF_NAVIGATION_ORDER.flatMap(
      (to) => {
        const desktopItem = STAFF_NAVIGATION.find((item) => item.to === to);
        if (!desktopItem || to === "/home" || to === "/assets") return [];
        return to === "/bookings"
          ? [to, ...STAFF_LOAN_NAVIGATION.map((item) => item.to)]
          : [to];
      }
    );
    const moreItems = getStaffMobileMoreItems(
      DEFAULT_STAFF_NAVIGATION_ORDER,
      true
    );

    expect(moreItems.map((item) => item.to)).toEqual(expectedDestinations);
    expect(moreItems.map((item) => item.to)).not.toContain("/operations");
    for (const item of moreItems) {
      const desktopItem = STAFF_NAVIGATION.find(
        (candidate) => candidate.to === item.to
      );
      if (desktopItem) {
        expect(item.label).toBe(desktopItem.label);
        expect(item.Icon).toBe(desktopItem.Icon);
        expect(item.group).toBe(desktopItem.group);
      }
    }
    for (const desktopItem of STAFF_LOAN_NAVIGATION) {
      const mobileItem = moreItems.find((item) => item.to === desktopItem.to);
      expect(mobileItem?.label).toBe(desktopItem.label);
      expect(mobileItem?.Icon).toBe(desktopItem.Icon);
      expect(mobileItem?.group).toBe(desktopItem.group);
    }
  });

  it("keeps Operations out of the staff phone tabs", () => {
    renderStaffShell();

    const navigation = screen.getByRole("navigation", {
      name: "IOIO staff mobile navigation",
    });
    expect(screen.getByRole("main")).toHaveClass(
      "w-full",
      "min-w-0",
      "max-w-7xl",
      "px-4"
    );
    expect(within(navigation).getByText("Home")).toBeInTheDocument();
    expect(within(navigation).getByText("Assets")).toBeInTheDocument();
    expect(within(navigation).getByText("Checkout")).toBeInTheDocument();
    expect(within(navigation).getByText("More")).toBeInTheDocument();
    expect(within(navigation).queryByText("Operations")).toBeNull();
  });

  it("uses the shared canonical Staff order by default", () => {
    renderNavigation("/home", DEFAULT_STAFF_NAVIGATION_ORDER);

    expect(
      navigationLabels(
        screen.getByRole("navigation", {
          name: "IOIO staff navigation",
        })
      )
    ).toEqual([
      "Dashboard",
      "Handbook",
      "Inventory",
      "Categories",
      "Locations",
      "Loans",
      "Calendar",
      "Analytics",
      "Settings",
      "Archive",
      "Trash",
    ]);
  });

  it("selects Loans on the organization loan list only", () => {
    renderNavigation("/bookings");

    expectSelected(screen.getByRole("link", { name: "Loans" }), true);
    expectSelected(screen.getByRole("link", { name: "My Loans" }), false);
    expect(screen.getByRole("link", { name: "Loans" })).toHaveAttribute(
      "href",
      "/bookings"
    );
    expect(screen.getByRole("link", { name: "My Loans" })).toHaveAttribute(
      "href",
      "/ioio/loans"
    );
  });

  it("keeps the legacy filtered booking list separate from personal My Loans", () => {
    renderNavigation("/bookings?mine=1");

    expectSelected(screen.getByRole("link", { name: "Loans" }), false);
    expectSelected(screen.getByRole("link", { name: "My Loans" }), false);
    expect(
      screen.getByRole("button", { name: "Collapse Loans" })
    ).toHaveAttribute("aria-expanded", "true");
  });

  it("keeps nested booking details under Loans even with a mine query", () => {
    renderNavigation("/bookings/loan-123?mine=1");

    expectSelected(screen.getByRole("link", { name: "Loans" }), true);
    expectSelected(screen.getByRole("link", { name: "My Loans" }), false);
  });

  it("selects personal My Loans on the shared IOIO loans route", () => {
    renderNavigation("/ioio/loans");

    expectSelected(screen.getByRole("link", { name: "Loans" }), false);
    expectSelected(screen.getByRole("link", { name: "My Loans" }), true);
    expect(
      screen.getByRole("button", { name: "Collapse Loans" })
    ).toHaveAttribute("aria-expanded", "true");
  });

  it("keeps the staff navigation without Ask IOIO or removed sidebar entries", () => {
    renderNavigation("/bookings", [
      "/home",
      "/handbook",
      "/assets",
      "/staff/archived",
      "/staff/trash",
      "/categories",
      "/locations",
      "/bookings",
      "/calendar",
      "/reports",
      "/settings",
    ]);

    for (const label of [
      "Dashboard",
      "Handbook",
      "Inventory",
      "Archive",
      "Trash",
      "Categories",
      "Locations",
      "Loans",
      "My Loans",
      "Calendar",
      "Analytics",
      "Settings",
    ]) {
      expect(screen.getByRole("link", { name: label })).toBeInTheDocument();
    }
    expect(screen.queryByRole("link", { name: "Ask IOIO" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Import" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Organize" })).toBeNull();

    for (const label of ["Operations", "Lab Tasks", "Purchasing", "TA Hours"]) {
      expect(
        screen.queryByRole("link", { name: label })
      ).not.toBeInTheDocument();
    }
  });
});

describe("StaffShell navigation order persistence", () => {
  beforeEach(() => window.localStorage.clear());

  it("keeps one custom order across navigation and a shell remount", async () => {
    const rendered = renderStaffShell();
    const nav = screen.getByRole("navigation", {
      name: "IOIO staff navigation",
    });
    await waitFor(() => {
      expect(navigationLabels(nav)).toEqual([
        "Dashboard",
        "Handbook",
        "Inventory",
        "Categories",
        "Locations",
        "Loans",
        "Calendar",
        "Analytics",
        "Settings",
        "Archive",
        "Trash",
      ]);
    });

    const inventory = within(nav).getByRole("link", { name: "Inventory" });
    const dashboard = within(nav).getByRole("link", { name: "Dashboard" });
    const dataTransfer = {
      effectAllowed: "",
      dropEffect: "",
      setData: () => undefined,
      getData: () => "/assets",
    };
    fireEvent.dragStart(inventory, { dataTransfer });
    fireEvent.drop(dashboard, { dataTransfer });

    await waitFor(() => {
      expect(navigationLabels(nav).slice(0, 5)).toEqual([
        "Dashboard",
        "Inventory",
        "Handbook",
        "Categories",
        "Locations",
      ]);
    });

    await userEvent.click(within(nav).getByRole("link", { name: "Settings" }));
    await waitFor(() =>
      expect(
        within(nav).getByRole("link", { name: "Settings" })
      ).toHaveAttribute("aria-current", "page")
    );
    expect(navigationLabels(nav).slice(0, 5)).toEqual([
      "Dashboard",
      "Inventory",
      "Handbook",
      "Categories",
      "Locations",
    ]);

    rendered.unmount();
    renderStaffShell({ initialEntry: "/assets" });
    const refreshedNav = screen.getByRole("navigation", {
      name: "IOIO staff navigation",
    });
    await waitFor(() => {
      expect(navigationLabels(refreshedNav).slice(0, 5)).toEqual([
        "Dashboard",
        "Inventory",
        "Handbook",
        "Categories",
        "Locations",
      ]);
    });
  });

  it("does not share a saved order between users or organizations", async () => {
    const firstUser = renderStaffShell({
      userId: "staff-1",
      organizationId: "org-1",
    });
    const nav = screen.getByRole("navigation", {
      name: "IOIO staff navigation",
    });
    await waitFor(() =>
      expect(navigationLabels(nav)).toEqual([
        "Dashboard",
        "Handbook",
        "Inventory",
        "Categories",
        "Locations",
        "Loans",
        "Calendar",
        "Analytics",
        "Settings",
        "Archive",
        "Trash",
      ])
    );

    const inventory = within(nav).getByRole("link", { name: "Inventory" });
    const dashboard = within(nav).getByRole("link", { name: "Dashboard" });
    const dataTransfer = {
      effectAllowed: "",
      dropEffect: "",
      setData: () => undefined,
      getData: () => "/assets",
    };
    fireEvent.dragStart(inventory, { dataTransfer });
    fireEvent.drop(dashboard, { dataTransfer });
    await waitFor(() => expect(navigationLabels(nav)[1]).toBe("Inventory"));

    firstUser.unmount();
    renderStaffShell({ userId: "staff-2", organizationId: "org-1" });
    const otherUserNav = screen.getByRole("navigation", {
      name: "IOIO staff navigation",
    });
    await waitFor(() =>
      expect(navigationLabels(otherUserNav)[1]).toBe("Handbook")
    );
  });
});

describe("StaffShell account controls", () => {
  it("keeps shell actions and content spacing without a header divider", () => {
    renderStaffShell();

    const header = screen.getByTestId("ioio-mobile-header");
    expect(header).not.toHaveClass("border-b");
    expect(within(header).getByText("Morgan Staff")).toBeInTheDocument();
    expect(screen.queryByLabelText(/Account role:/)).toBeNull();
    expect(screen.queryByRole("link", { name: "Account settings" })).toBeNull();
    expect(screen.getAllByRole("link", { name: "Settings" })).toHaveLength(1);
    expect(screen.getAllByText("Morgan Staff")).toHaveLength(3);
    expect(screen.queryByText("Signed in")).not.toBeInTheDocument();
    expect(screen.getAllByRole("region", { name: "Account" })).toHaveLength(1);
    expect(
      within(header).getByRole("button", {
        name: "Open lab status notifications",
      })
    ).toBeInTheDocument();
    expect(
      within(header).getByRole("link", { name: /Open Basket/ })
    ).toBeInTheDocument();
    expect(within(header).getByText("Basket")).toBeInTheDocument();
    expect(screen.getByRole("main")).toHaveClass("pt-2");
  });

  it("adds a staff inventory item to the shared basket and opens checkout", async () => {
    window.sessionStorage.clear();
    const user = userEvent.setup();
    renderStaffShell({ initialEntry: "/assets", includeBorrowAction: true });

    await user.click(
      screen.getByRole("button", { name: "Add to borrow list" })
    );
    const basketLink = await within(
      screen.getByTestId("ioio-mobile-header")
    ).findByRole("link", { name: /Open Basket, 1 selected item/ });
    expect(within(basketLink).getByText("1")).toBeInTheDocument();

    await user.click(basketLink);
    expect(
      await screen.findByText("Shared IOIO checkout route")
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(window.sessionStorage.getItem("ioio-student-checkout")).toContain(
        '"id":"motor-1"'
      );
    });
  });

  it("does not expose workspace switching or workspace management", async () => {
    const user = userEvent.setup();
    renderStaffShell();

    await screen.findByRole("region", { name: "Account" });
    expect(screen.queryByText("Workspace")).toBeNull();
    expect(
      screen.queryByRole("button", { name: /current workspace/i })
    ).toBeNull();
    expect(
      screen.queryByRole("link", { name: "Manage workspaces" })
    ).toBeNull();
    expect(screen.queryByRole("link", { name: "Invite your team" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "More destinations" }));

    expect(screen.queryByText("Workspace")).toBeNull();
    expect(
      screen.queryByRole("button", { name: /current workspace/i })
    ).toBeNull();
    expect(
      screen.queryByRole("link", { name: "Manage workspaces" })
    ).toBeNull();
  });
});
