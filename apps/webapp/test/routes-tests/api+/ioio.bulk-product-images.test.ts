import { beforeEach, describe, expect, it, vi } from "vitest";
import { ShelfError } from "~/utils/error";
import { action, loader } from "~/routes/api+/ioio.bulk-product-images";
import { createActionArgs, createLoaderArgs } from "@mocks/remix";

const mocks = vi.hoisted(() => ({
  permission: vi.fn(),
  status: vi.fn(),
  start: vi.fn(),
  cancel: vi.fn(),
}));

// why: membership and permissions come from the authenticated database context.
vi.mock("~/utils/roles.server", () => ({
  requirePermission: mocks.permission,
}));

// why: verify the route's actual role gate and request scope without connecting to a queue database.
vi.mock("~/modules/ioio-staff/bulk-image-queue.server", () => ({
  readBulkImageStatus: mocks.status,
  startBulkImageRun: mocks.start,
  cancelBulkImageRun: mocks.cancel,
}));

const endpoint = "http://localhost/api/ioio/bulk-product-images";
const context = { getSession: () => ({ userId: "staff" }) } as never;

const ownerAccess = {
  role: "OWNER",
  organizationId: "lab",
  currentOrganization: { type: "TEAM" },
  userOrganizations: [
    {
      organizationId: "lab",
      roles: ["OWNER"],
      organization: { type: "TEAM" },
    },
  ],
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.permission.mockResolvedValue(ownerAccess);
  mocks.status.mockResolvedValue({ remaining: 1 });
});

describe("inventory image discovery requests", () => {
  it.each([
    ["?summary", false, true],
    ["?missing", true, false],
    ["", false, false],
  ])(
    "returns the requested status for %s",
    async (query, showMissing, summary) => {
      const response = await loader(
        createLoaderArgs({ request: new Request(endpoint + query), context })
      );
      expect(response.status).toBe(200);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect(mocks.status).toHaveBeenCalledExactlyOnceWith("lab", showMissing, {
        summary,
      });
    }
  );

  it("rejects a student before reading or mutating discovery", async () => {
    mocks.permission.mockResolvedValue({
      role: "SELF_SERVICE",
      organizationId: "lab",
      currentOrganization: { type: "TEAM" },
      userOrganizations: [],
    });
    const read = await loader(
      createLoaderArgs({ request: new Request(endpoint), context })
    );
    const write = await action(
      createActionArgs({
        request: new Request(endpoint, {
          method: "POST",
          body: new URLSearchParams({ intent: "start" }),
        }),
        context,
      })
    );
    expect(read.status).toBe(403);
    expect(write.status).toBe(403);
    expect(mocks.status).not.toHaveBeenCalled();
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it("requires the asset edit permission before starting discovery", async () => {
    mocks.permission.mockResolvedValueOnce(ownerAccess).mockRejectedValueOnce(
      new ShelfError({
        cause: null,
        label: "Permission",
        status: 403,
        message: "Asset edit denied.",
      })
    );
    const response = await action(
      createActionArgs({
        request: new Request(endpoint, {
          method: "POST",
          body: new URLSearchParams({ intent: "start" }),
        }),
        context,
      })
    );
    expect(response.status).toBe(403);
    expect(mocks.permission).toHaveBeenCalledTimes(2);
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it("uses the authenticated organization when cancelling a run", async () => {
    const runId = "8af2f075-ef1f-4439-8e2c-819b79fdc8b7";
    const response = await action(
      createActionArgs({
        request: new Request(endpoint, {
          method: "POST",
          body: new URLSearchParams({
            intent: "cancel",
            runId,
            organizationId: "another-lab",
          }),
        }),
        context,
      })
    );
    expect(response.status).toBe(200);
    expect(mocks.cancel).toHaveBeenCalledExactlyOnceWith("lab", runId);
  });
});
