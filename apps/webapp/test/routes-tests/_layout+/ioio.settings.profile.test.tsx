import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireIoioBorrowerAccess: vi.fn(),
  requireIoioPersonalAccountSettings: vi.fn(),
  getUserByID: vi.fn(),
  updateUser: vi.fn(),
}));

// why: these tests exercise the settings route after the IOIO membership check
// and verify that it only writes fields for the authenticated account.
vi.mock("~/modules/ioio-student/route.server", () => ({
  requireIoioBorrowerAccess: mocks.requireIoioBorrowerAccess,
  requireIoioPersonalAccountSettings: mocks.requireIoioPersonalAccountSettings,
}));

// why: Prisma access is external to this route action; spies let tests confirm
// exactly which account and profile fields the action updates.
vi.mock("~/modules/user/service.server", () => ({
  getUserByID: mocks.getUserByID,
  updateUser: mocks.updateUser,
}));

import Settings, { action, loader } from "~/routes/_layout+/ioio.settings";
import AccountSettings, {
  loader as accountLoader,
} from "~/routes/_layout+/ioio.settings.account";

const context = {
  getSession: () => ({ userId: "signed-in-user", email: "user@example.com" }),
};

function makeArgs(
  method: "GET" | "POST",
  fields?: Record<string, string>,
  path = "/ioio/settings"
) {
  return {
    request: new Request(`http://localhost${path}`, {
      method,
      ...(fields ? { body: new URLSearchParams(fields) } : {}),
    }),
    params: {},
    context,
  } as never;
}

describe("IOIO personal profile settings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireIoioBorrowerAccess.mockResolvedValue({
      userId: "signed-in-user",
      role: "SELF_SERVICE",
    });
    mocks.requireIoioPersonalAccountSettings.mockResolvedValue({
      userId: "signed-in-user",
      role: "SELF_SERVICE",
    });
    mocks.getUserByID.mockResolvedValue({
      email: "user@example.com",
      firstName: "Before",
      lastName: "Name",
      displayName: null,
      sso: false,
    });
    mocks.updateUser.mockResolvedValue({});
  });

  it("shows only the profile form and saves a student's name", async () => {
    const router = createMemoryRouter(
      [
        {
          path: "/ioio/settings",
          Component: Settings,
          loader: ({ request }) =>
            loader({
              ...(makeArgs("GET") as Parameters<typeof loader>[0]),
              request,
            }),
          action: ({ request }) =>
            action({
              ...(makeArgs("POST") as Parameters<typeof action>[0]),
              request,
            }),
          children: [
            {
              path: "account",
              Component: AccountSettings,
              loader: () => accountLoader(makeArgs("GET")),
            },
          ],
        },
      ],
      { initialEntries: ["/ioio/settings"] }
    );
    const user = userEvent.setup();
    render(<RouterProvider router={router} />);

    const firstName = await screen.findByLabelText("First name");
    expect(screen.queryByLabelText("New email address")).toBeNull();
    expect(screen.queryByLabelText("New password")).toBeNull();
    expect(screen.getByRole("link", { name: "Profile" })).toHaveAttribute(
      "aria-current",
      "page"
    );

    await user.clear(firstName);
    await user.type(firstName, "Updated");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Profile updated."
    );
    expect(mocks.updateUser).toHaveBeenCalledWith({
      id: "signed-in-user",
      firstName: "Updated",
      lastName: "Name",
    });
    expect(router.state.location.pathname).toBe("/ioio/settings");
  });

  it.each(["SELF_SERVICE", "ADMIN", "OWNER"])(
    "loads the signed-in profile for the %s role",
    async (role) => {
      mocks.requireIoioBorrowerAccess.mockResolvedValue({
        userId: "signed-in-user",
        role,
      });

      const result = (await loader(
        makeArgs("GET", undefined, "/ioio/settings/account")
      )) as {
        profile: Record<string, unknown>;
      };

      expect(result.profile).toMatchObject({
        role,
        firstName: "Before",
      });
      expect(mocks.getUserByID).toHaveBeenCalledWith(
        "signed-in-user",
        expect.any(Object)
      );
    }
  );

  it.each(["SELF_SERVICE", "ADMIN", "OWNER"])(
    "lets the %s account update only its own name",
    async (role) => {
      mocks.requireIoioPersonalAccountSettings.mockResolvedValue({
        userId: "signed-in-user",
        role,
      });

      const result = (await action(
        makeArgs("POST", {
          intent: "update-name",
          firstName: "Updated",
          lastName: "Person",
          email: "attacker@example.com",
          role: "OWNER",
          borrowingApprovalStatus: "APPROVED",
        })
      )) as { data: { success: boolean; message: string } };

      expect(result.data).toMatchObject({
        success: true,
        message: "Profile updated.",
      });
      expect(mocks.updateUser).toHaveBeenCalledWith({
        id: "signed-in-user",
        firstName: "Updated",
        lastName: "Person",
      });
    }
  );

  it("keeps SSO names managed by the provider while allowing a personal display name", async () => {
    mocks.getUserByID.mockResolvedValue({
      sso: true,
      firstName: "Provider",
      lastName: "Name",
    });

    const forbiddenUpdate = (await action(
      makeArgs("POST", {
        intent: "update-name",
        firstName: "Changed",
        lastName: "Name",
      })
    )) as { data: { error: { message: string } } };
    expect(forbiddenUpdate.data.error.message).toMatch(
      /managed by your organization/i
    );
    expect(mocks.updateUser).not.toHaveBeenCalled();

    const updateDisplayName = (await action(
      makeArgs("POST", {
        intent: "update-display-name",
        displayName: "Preferred Name",
        role: "OWNER",
      })
    )) as { data: { success: boolean } };
    expect(updateDisplayName.data.success).toBe(true);
    expect(mocks.updateUser).toHaveBeenCalledWith({
      id: "signed-in-user",
      displayName: "Preferred Name",
      firstName: "Provider",
      lastName: "Name",
    });
  });
});
