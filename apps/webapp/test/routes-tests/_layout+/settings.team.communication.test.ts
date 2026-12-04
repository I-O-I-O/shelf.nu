// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { createActionArgs } from "@mocks/remix";

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  findStudents: vi.fn(),
  send: vi.fn(),
}));
// why: these tests exercise the route boundary with simulated staff and student sessions.
vi.mock("~/modules/ioio-staff/access.server", () => ({
  requireIoioStaffAccess: mocks.authorize,
}));
// why: verify organization scoping without any live database connection.
vi.mock("~/database/db.server", () => ({
  db: { user: { findMany: mocks.findStudents } },
}));
// why: intercept any attempt to send and avoid using SMTP.
vi.mock("~/emails/email.worker.server", () => ({
  monitoredReplyAddress: () => "ioiolab@proton.me",
  triggerEmail: mocks.send,
}));
import { action } from "~/routes/_layout+/settings.team.communication";
import { SERVER_URL } from "~/utils/env";

function request(intent: string) {
  return createActionArgs({
    request: new Request(`${SERVER_URL}/settings/team/communication`, {
      method: "POST",
      headers: { origin: new URL(SERVER_URL).origin },
      body: new URLSearchParams({
        students: "selected-user",
        subject: "Hello {{firstName}}",
        body: "Test",
        intent,
      }),
    }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.authorize.mockResolvedValue({
    organizationId: "active-lab",
    userId: "staff",
  });
  mocks.findStudents.mockResolvedValue([]);
});

it("denies students before looking up any recipients", async () => {
  mocks.authorize.mockRejectedValueOnce(new Response(null, { status: 403 }));
  await expect(action(request("send"))).rejects.toMatchObject({ status: 403 });
  expect(mocks.findStudents).not.toHaveBeenCalled();
  expect(mocks.send).not.toHaveBeenCalled();
});

it("refuses recipient IDs outside the selected lab", async () => {
  await expect(action(request("send"))).resolves.toMatchObject({
    init: { status: 403 },
  });
  expect(mocks.findStudents).toHaveBeenCalledWith(
    expect.objectContaining({
      where: {
        deletedAt: null,
        id: { in: ["selected-user"] },
        userOrganizations: {
          some: {
            organizationId: "active-lab",
            roles: { equals: ["SELF_SERVICE"] },
          },
        },
      },
    })
  );
  expect(mocks.send).not.toHaveBeenCalled();
});

it("requires a fresh preview and confirmation for a valid student recipient", async () => {
  mocks.findStudents.mockResolvedValue([
    { id: "selected-user", email: "student@example.org", firstName: "Alex" },
  ]);
  await expect(action(request("send"))).resolves.toMatchObject({
    init: { status: 400 },
  });
  expect(mocks.send).not.toHaveBeenCalled();
  await expect(action(request("preview"))).resolves.toMatchObject({
    kind: "preview",
    previews: [{ subject: "Hello Alex" }],
  });
});
