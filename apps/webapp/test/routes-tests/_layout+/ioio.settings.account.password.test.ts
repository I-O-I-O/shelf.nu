// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  changeAccountPassword: vi.fn(),
  sendResetPasswordLink: vi.fn(),
  requireIoioPersonalAccountSettings: vi.fn(),
  destroySession: vi.fn(),
  signInWithEmail: vi.fn(),
  refreshAccessToken: vi.fn(),
  getUserByID: vi.fn(),
  updateUserEmail: vi.fn(),
  generateLink: vi.fn(),
  verifyOtp: vi.fn(),
  getAuthUser: vi.fn(),
  signOut: vi.fn(),
  sendEmail: vi.fn(),
  assertEmailChangeAllowed: vi.fn(),
}));

// why: the action's auth service calls Supabase and sends email; these spies
// verify the route passes only the authenticated account and expected fields.
vi.mock("~/modules/auth/service.server", () => ({
  changeAccountPassword: mocks.changeAccountPassword,
  sendResetPasswordLink: mocks.sendResetPasswordLink,
  refreshAccessToken: mocks.refreshAccessToken,
  signInWithEmail: mocks.signInWithEmail,
}));

// why: the route authorization depends on the IOIO organization membership;
// the route action behavior is tested after that boundary resolves.
vi.mock("~/modules/ioio-student/route.server", () => ({
  requireIoioPersonalAccountSettings: mocks.requireIoioPersonalAccountSettings,
}));

// why: account email and email-change integrations are unrelated to password
// actions tested here.
vi.mock("~/modules/user/service.server", () => ({
  getUserByID: mocks.getUserByID,
  updateUserEmail: mocks.updateUserEmail,
}));
vi.mock("~/integrations/supabase/client", () => ({
  getSupabaseAdmin: () => ({
    auth: {
      admin: {
        generateLink: mocks.generateLink,
        getUserById: mocks.getAuthUser,
        signOut: mocks.signOut,
      },
      verifyOtp: mocks.verifyOtp,
    },
  }),
}));
vi.mock("~/emails/mail.server", () => ({ sendEmail: mocks.sendEmail }));
vi.mock("~/emails/change-user-email-address", () => ({
  changeEmailAddressHtmlEmail: vi.fn(),
  changeEmailAddressTextEmail: vi.fn(),
}));
vi.mock("~/modules/auth/sso-enforcement.server", () => ({
  assertEmailChangeAllowed: mocks.assertEmailChangeAllowed,
}));
vi.mock("~/components/user/password-change-form", () => ({
  default: () => null,
}));

import { action } from "~/routes/_layout+/ioio.settings.account";

const authSession = {
  userId: "student-1",
  email: "student@example.com",
  accessToken: "access-token",
  refreshToken: "refresh-token",
};

function callAction(
  fields: Record<string, string>,
  {
    cookie,
    session = authSession,
    setSession = vi.fn(),
  }: {
    cookie?: string;
    session?: typeof authSession;
    setSession?: ReturnType<typeof vi.fn>;
  } = {}
) {
  const form = new URLSearchParams(fields);
  return action({
    request: new Request("http://localhost/ioio/settings/account", {
      method: "POST",
      body: form,
      headers: cookie ? { Cookie: cookie } : undefined,
    }),
    params: {},
    context: {
      getSession: () => session,
      destroySession: mocks.destroySession,
      setSession,
    },
  } as never);
}

describe("IOIO account password actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireIoioPersonalAccountSettings.mockResolvedValue({
      userId: authSession.userId,
    });
    mocks.changeAccountPassword.mockResolvedValue(undefined);
    mocks.sendResetPasswordLink.mockResolvedValue(undefined);
    mocks.signInWithEmail.mockResolvedValue({
      userId: authSession.userId,
    });
    mocks.refreshAccessToken.mockResolvedValue({
      accessToken: "refreshed-access-token",
      refreshToken: "refreshed-refresh-token",
    });
    mocks.getUserByID.mockResolvedValue({
      email: authSession.email,
      firstName: "Test",
      lastName: "Student",
      displayName: null,
    });
    mocks.generateLink.mockResolvedValue({
      data: {
        user: { id: authSession.userId },
        properties: { email_otp: "123456" },
      },
      error: null,
    });
    mocks.verifyOtp.mockResolvedValue({
      data: { user: { id: authSession.userId } },
      error: null,
    });
  });

  it("requires current, new, and confirmation passwords before calling Auth", async () => {
    const result = (await callAction({
      intent: "changePassword",
      type: "changePassword",
      newPassword: "new-password-123",
      confirmPassword: "new-password-123",
    })) as { data: { error: { message: string } } };

    expect(result.data.error.message).toContain(
      "Current password is required."
    );
    expect(mocks.changeAccountPassword).not.toHaveBeenCalled();
  });

  it("rejects a missing new password and confirmation", async () => {
    const result = (await callAction({
      intent: "changePassword",
      type: "changePassword",
      currentPassword: "current-password",
    })) as { data: { error: { message: string } } };

    expect(result.data.error.message).toMatch(/password/i);
    expect(mocks.changeAccountPassword).not.toHaveBeenCalled();
  });

  it("rejects mismatched or policy-invalid new passwords", async () => {
    const mismatch = (await callAction({
      intent: "changePassword",
      type: "changePassword",
      currentPassword: "current-password",
      newPassword: "new-password-123",
      confirmPassword: "different-password-123",
    })) as { data: { error: { message: string } } };
    expect(mismatch.data.error.message).toContain(
      "New password and confirmation must match."
    );

    const weakPassword = (await callAction({
      intent: "changePassword",
      type: "changePassword",
      currentPassword: "current-password",
      newPassword: "short",
      confirmPassword: "short",
    })) as { data: { error: { message: string } } };
    expect(weakPassword.data.error.message).toContain(
      "Password is too short. Minimum 8 characters."
    );
    expect(mocks.changeAccountPassword).not.toHaveBeenCalled();
  });

  it("sends a neutral reset request to the signed-in user's email", async () => {
    const result = (await callAction({
      intent: "requestPasswordReset",
      type: "requestPasswordReset",
    })) as { data: { resetEmailRequested: boolean } };

    expect(result.data.resetEmailRequested).toBe(true);
    expect(mocks.sendResetPasswordLink).toHaveBeenCalledWith(
      "student@example.com"
    );
    expect(mocks.changeAccountPassword).not.toHaveBeenCalled();
  });

  it("uses the shared current-password verifier and ends the Shelf session", async () => {
    const result = (await callAction({
      intent: "changePassword",
      type: "changePassword",
      currentPassword: "current-password",
      newPassword: "new-password-123",
      confirmPassword: "new-password-123",
    })) as Response;

    expect(mocks.changeAccountPassword).toHaveBeenCalledWith({
      id: "student-1",
      accessToken: "access-token",
      refreshToken: "refresh-token",
      currentPassword: "current-password",
      newPassword: "new-password-123",
    });
    expect(mocks.destroySession).toHaveBeenCalledOnce();
    expect(result.headers.get("Location")).toBe("/login?password_changed=true");
  });

  it("sends an email change code to the new address after checking the current password", async () => {
    const result = (await callAction({
      intent: "change-email",
      currentPassword: "current-password",
      newEmail: "new@example.com",
    })) as { data: { awaitingEmailVerification: boolean; message: string } };

    expect(mocks.signInWithEmail).toHaveBeenCalledWith(
      authSession.email,
      "current-password"
    );
    expect(mocks.generateLink).toHaveBeenCalledWith({
      type: "email_change_new",
      email: authSession.email,
      newEmail: "new@example.com",
    });
    expect(mocks.sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: "new@example.com" })
    );
    expect(result.data).toMatchObject({
      awaitingEmailVerification: true,
      message: "A verification code was sent to new@example.com.",
    });
    expect(mocks.updateUserEmail).not.toHaveBeenCalled();
  });

  async function initiate(newEmail = "new@example.com") {
    const result = await callAction({
      intent: "change-email",
      currentPassword: "current-password",
      newEmail,
    });
    if (result instanceof Response || !result.init) {
      throw new Error("Email change was not initiated");
    }
    const header = new Headers(result.init.headers).get("Set-Cookie");
    if (!header) throw new Error("Missing pending email change cookie");
    return { cookie: header.split(";")[0], header };
  }

  it.each([
    { newEmail: "other@example.com", otp: "123456" },
    { newEmail: "new@example.com", otp: "654321" },
  ])(
    "rejects a different pending address or code before contacting Auth",
    async ({ newEmail, otp }) => {
      const { cookie } = await initiate();
      const result = await callAction(
        { intent: "verify-email", newEmail, otp },
        { cookie }
      );
      expect(result).toMatchObject({ init: { status: 400 } });
      expect(mocks.verifyOtp).not.toHaveBeenCalled();
      expect(mocks.updateUserEmail).not.toHaveBeenCalled();
    }
  );

  it("rejects another account's pending change even when its cookie and code are supplied", async () => {
    const { cookie } = await initiate();
    const result = await callAction(
      { intent: "verify-email", newEmail: "new@example.com", otp: "123456" },
      { cookie, session: { ...authSession, userId: "other-account" } }
    );
    expect(result).toMatchObject({ init: { status: 400 } });
    expect(mocks.verifyOtp).not.toHaveBeenCalled();
    expect(mocks.updateUserEmail).not.toHaveBeenCalled();
  });

  it("rejects verification without a pending challenge", async () => {
    const result = await callAction({
      intent: "verify-email",
      newEmail: "new@example.com",
      otp: "123456",
    });
    expect(result).toMatchObject({ init: { status: 400 } });
    expect(mocks.verifyOtp).not.toHaveBeenCalled();
  });

  it("does not update Shelf when Auth returns a different account", async () => {
    const { cookie } = await initiate();
    mocks.verifyOtp.mockResolvedValueOnce({
      data: { user: { id: "other-account" } },
      error: null,
    });
    const result = await callAction(
      { intent: "verify-email", newEmail: "new@example.com", otp: "123456" },
      { cookie }
    );
    expect(result).toMatchObject({ init: { status: 400 } });
    expect(mocks.updateUserEmail).not.toHaveBeenCalled();
  });

  it("accepts a verified code without a session only for the matching provider account and address", async () => {
    const { cookie } = await initiate();
    mocks.verifyOtp.mockResolvedValueOnce({
      data: { user: {} },
      error: null,
    });
    mocks.getAuthUser.mockResolvedValueOnce({
      data: { user: { id: authSession.userId, new_email: "new@example.com" } },
      error: null,
    });

    const result = await callAction(
      { intent: "verify-email", newEmail: "new@example.com", otp: "123456" },
      { cookie }
    );

    expect(mocks.getAuthUser).toHaveBeenCalledWith(authSession.userId);
    expect(result).toMatchObject({ data: { ok: true } });
  });

  it("rejects a sessionless verification when the provider pending address differs", async () => {
    const { cookie } = await initiate();
    mocks.verifyOtp.mockResolvedValueOnce({
      data: { user: {} },
      error: null,
    });
    mocks.getAuthUser.mockResolvedValueOnce({
      data: {
        user: { id: authSession.userId, new_email: "other@example.com" },
      },
      error: null,
    });

    const result = await callAction(
      { intent: "verify-email", newEmail: "new@example.com", otp: "123456" },
      { cookie }
    );

    expect(result).toMatchObject({ init: { status: 400 } });
    expect(mocks.updateUserEmail).not.toHaveBeenCalled();
  });

  it("updates the email only after the new address OTP is verified", async () => {
    const { cookie, header } = await initiate();
    expect(header).toContain("HttpOnly");
    expect(header).not.toContain("123456");
    const setSession = vi.fn();
    const result = await callAction(
      { intent: "verify-email", newEmail: "new@example.com", otp: "123456" },
      { cookie, setSession }
    );

    expect(mocks.verifyOtp).toHaveBeenCalledWith({
      email: "new@example.com",
      token: "123456",
      type: "email_change",
    });
    expect(mocks.updateUserEmail).toHaveBeenCalledWith({
      userId: "student-1",
      currentEmail: authSession.email,
      newEmail: "new@example.com",
    });
    expect(setSession).toHaveBeenCalledWith({
      accessToken: "refreshed-access-token",
      refreshToken: "refreshed-refresh-token",
    });
    expect(mocks.signOut).toHaveBeenCalledWith(
      "refreshed-access-token",
      "others"
    );
    expect(result).toMatchObject({ data: { ok: true } });
    if (!(result instanceof Response)) {
      expect(new Headers(result.init?.headers).get("Set-Cookie")).toContain(
        "Max-Age=0"
      );
    }
  });
});
