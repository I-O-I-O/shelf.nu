import { OrganizationRoles } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { db } from "~/database/db.server";
import { createInvite } from "~/modules/invite/service.server";
import { revokeAccessToOrganization } from "./service.server";
import { resolveUserAction } from "./utils.server";

// @vitest-environment node

// why: the resend path writes invites and sends email
vi.mock("../invite/service.server", () => ({ createInvite: vi.fn() }));

// why: revocation deletes rows and sends email; the guard under test must stop
// it before that happens
vi.mock("./service.server", () => ({
  revokeAccessToOrganization: vi.fn(),
  changeUserRole: vi.fn(),
  transferEntitiesToNewOwner: vi.fn(),
}));

// why: resend invalidates prior invites for the same invitee first
vi.mock("~/database/db.server", () => ({
  db: {
    invite: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
    userOrganization: { findFirst: vi.fn() },
    organization: {
      findUniqueOrThrow: vi
        .fn()
        .mockResolvedValue({ name: "Org", customEmailFooter: null }),
    },
  },
}));

// why: success notifications are a side effect, not part of the contract
vi.mock("~/utils/emitter/send-notification.server", () => ({
  sendNotification: vi.fn(),
}));

// why: avoids a real mail transport
vi.mock("~/emails/mail.server", () => ({ sendEmail: vi.fn() }));

/** Builds the resend POST an attacker would hand-craft */
function resendRequest(userFriendlyRole: string) {
  const body = new URLSearchParams({
    intent: "resend",
    email: "invitee@example.com",
    name: "Invitee",
    teamMemberId: "tm-1",
    userFriendlyRole,
  });

  return new Request("http://localhost/settings/team/invites", {
    method: "POST",
    body,
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
  });
}

describe("resolveUserAction — resend invite role", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Only the fact that it resolved matters here; the assertions are on the
    // arguments createInvite was called with, not on its return value.
    vi.mocked(createInvite).mockResolvedValue({ id: "invite-1" } as Awaited<
      ReturnType<typeof createInvite>
    >);
  });

  it("refuses to resend an invite as Owner", async () => {
    await expect(
      resolveUserAction(
        resendRequest("Owner"),
        "org-1",
        "admin-user",
        OrganizationRoles.ADMIN
      )
    ).rejects.toThrow(/invalid role/i);

    // The invite must never be created — that write is the escalation
    expect(createInvite).not.toHaveBeenCalled();
  });

  it("still resends an invite for an invitable role", async () => {
    await resolveUserAction(
      resendRequest("Student"),
      "org-1",
      "admin-user",
      OrganizationRoles.ADMIN
    );

    expect(createInvite).toHaveBeenCalledWith(
      expect.objectContaining({ roles: [OrganizationRoles.SELF_SERVICE] })
    );
  });
});

/** Builds the revoke-access POST an attacker would hand-craft */
function revokeRequest(targetUserId: string) {
  const body = new URLSearchParams({
    intent: "revokeAccess",
    userId: targetUserId,
  });

  return new Request("http://localhost/settings/team/users", {
    method: "POST",
    body,
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
  });
}

it.each([OrganizationRoles.ADMIN, OrganizationRoles.OWNER])(
  "rejects the retired workspace-removal intent even for %s",
  async (role) => {
    await expect(
      resolveUserAction(revokeRequest("student-1"), "org-1", "staff-1", role)
    ).rejects.toMatchObject({ status: 400 });
    expect(revokeAccessToOrganization).not.toHaveBeenCalled();
  }
);

it("prevents Staff from bypassing the Owner-only promotion through a resend", async () => {
  vi.clearAllMocks();
  await expect(
    resolveUserAction(
      resendRequest("Staff"),
      "org-1",
      "staff-1",
      OrganizationRoles.ADMIN
    )
  ).rejects.toMatchObject({ status: 403 });
  expect(db.invite.updateMany).not.toHaveBeenCalled();
  expect(createInvite).not.toHaveBeenCalled();
});
