import { beforeEach, describe, expect, it, vi } from "vitest";
import { createActionArgs, createLoaderArgs } from "@mocks/remix";
import {
  action,
  loader,
} from "~/routes/_layout+/ioio.settings.email-preferences";

const mocks = vi.hoisted(() => ({
  requireIoioBorrowerAccess: vi.fn(),
  getUserEmailPreferences: vi.fn(),
  updateUserEmailPreference: vi.fn(),
}));

// why: the route test verifies Staff self-service preferences without a workspace database.
vi.mock("~/modules/ioio-student/route.server", () => ({
  requireIoioBorrowerAccess: mocks.requireIoioBorrowerAccess,
}));
vi.mock("~/modules/email-preferences/service.server", () => ({
  EMAIL_PREFERENCE_CATEGORIES: [
    "BORROWING_CONFIRMATION",
    "RETURN_REMINDER",
    "EXTENSION_UPDATE",
    "READY_FOR_PICKUP",
    "CARD_ACCESS_UPDATE",
    "ANNUAL_ACCESS_UPDATE",
  ],
  getUserEmailPreferences: mocks.getUserEmailPreferences,
  updateUserEmailPreference: mocks.updateUserEmailPreference,
}));

const context = { getSession: () => ({ userId: "staff-1" }) } as never;

describe("IOIO email preferences for Staff", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireIoioBorrowerAccess.mockResolvedValue({
      userId: "staff-1",
      role: "ADMIN",
      organizationId: "team-1",
    });
    mocks.getUserEmailPreferences.mockResolvedValue({
      annualAccessUpdates: true,
    });
    mocks.updateUserEmailPreference.mockResolvedValue({
      annualAccessUpdates: false,
    });
  });

  it("loads preferences for a Staff account", async () => {
    await expect(
      loader(
        createLoaderArgs({
          context,
          request: new Request(
            "http://localhost/ioio/settings/email-preferences"
          ),
        })
      )
    ).resolves.toMatchObject({ preferences: { annualAccessUpdates: true } });
    expect(mocks.getUserEmailPreferences).toHaveBeenCalledWith("staff-1");
  });

  it("lets Staff update their own annual access request preference", async () => {
    const request = new Request(
      "http://localhost/ioio/settings/email-preferences",
      {
        method: "POST",
        body: new URLSearchParams({
          intent: "toggle",
          category: "ANNUAL_ACCESS_UPDATE",
          enabled: "false",
        }),
      }
    );

    await action(createActionArgs({ context, request }));

    expect(mocks.updateUserEmailPreference).toHaveBeenCalledWith(
      "staff-1",
      "ANNUAL_ACCESS_UPDATE",
      false
    );
  });
});
