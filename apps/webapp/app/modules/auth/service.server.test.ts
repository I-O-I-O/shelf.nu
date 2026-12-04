/**
 * Tests for the SSO guard on the legacy sign-in paths in the auth service:
 * password login, sending an email OTP, sending a password recovery link, and
 * verifying an email OTP.
 *
 * The decision is per-account, so no response given before authentication may
 * depend on it:
 * - password login and code verification ask it only after Supabase accepts
 *   the credentials, revoke the session that opened when it refuses, and only
 *   then answer (403 for a password, the wrong-code error for a code);
 * - sending a code or a reset link refuses silently, returning as a send does.
 *
 * The post-authentication decision is asked for the session's own user id.
 * `revokeAllSessions`, which ends a refused account's other sessions, is
 * covered at the end.
 *
 * @see {@link file://./service.server.ts}
 * @see {@link file://./sso-enforcement.server.ts} the decision itself
 */
import { AuthApiError } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Logger } from "~/utils/logger";
import {
  INVALID_CREDENTIALS_MESSAGE,
  INVALID_OTP_MESSAGE,
  endSessionByRefreshToken,
  revokeSession,
  revokeAllSessions,
  sendOTP,
  sendResetPasswordLink,
  signUpWithEmailPass,
  signInWithEmail,
  verifyOtpAndSignin,
  validateSession,
} from "./service.server";
import type * as SsoEnforcementModule from "./sso-enforcement.server";
import {
  getLegacyLoginDecision,
  getLegacyLoginDecisionForUser,
} from "./sso-enforcement.server";

// why: the decision has its own tests (sso-enforcement.server.test.ts); here
// only when each path asks it, and what it does with the answer, matters. The
// error builder stays real so the 403 is the one users actually see.
vi.mock("./sso-enforcement.server", async (importOriginal) => {
  const actual = await importOriginal<typeof SsoEnforcementModule>();
  return {
    createSsoRequiredError: actual.createSsoRequiredError,
    getLegacyLoginDecision: vi.fn(),
    getLegacyLoginDecisionForUser: vi.fn(),
  };
});

// why: session validation queries Supabase Auth tables; capture the parameterized
// SQL without connecting to a database.
const dbMocks = vi.hoisted(() => ({
  $executeRaw: vi.fn(),
  $queryRaw: vi.fn(),
}));
vi.mock("~/database/db.server", () => ({ db: dbMocks }));

// why: every guarded path ends in a Supabase Auth network call; the spies let
// the tests assert whether it was made, and whether a session was revoked.
const supabaseMocks = vi.hoisted(() => ({
  signUp: vi.fn(),
  signInWithPassword: vi.fn(),
  signInWithOtp: vi.fn(),
  verifyOtp: vi.fn(),
  admin: { signOut: vi.fn(), generateLink: vi.fn() },
}));
vi.mock("~/integrations/supabase/client", () => ({
  getSupabaseAdmin: vi.fn(() => ({ auth: supabaseMocks })),
}));

const { mockSendEmail } = vi.hoisted(() => ({ mockSendEmail: vi.fn() }));
// why: the mail queue is an external side effect; the generated Supabase
// recovery URL and code are asserted from the payload instead.
vi.mock("~/emails/mail.server", () => ({ sendEmail: mockSendEmail }));

// why: rendering an email template is unrelated to whether Supabase generated
// and Shelf sent the recovery credentials correctly.
vi.mock("~/emails/password-reset", () => ({
  renderPasswordResetEmail: vi.fn(({ resetUrl, otp }) => ({
    subject: "Reset your IOIO Lab password",
    text: `${resetUrl} ${otp}`,
    html: "<html>reset</html>",
  })),
}));

const EMAIL = "jane@acme.com";

/** A Supabase session shaped the way `mapAuthSession` reads it. */
const SUPABASE_SESSION = {
  access_token: "access",
  refresh_token: "refresh",
  expires_in: 3600,
  expires_at: 1_000,
  user: { id: "user-1", email: EMAIL },
};

/** The decision asked after authentication, keyed by the session's user. */
const AUTHENTICATED_DECISION_ARGS = { userId: "user-1", email: EMAIL };

/** Makes the decision refuse the address, by address and by user alike. */
function givenRefused() {
  const refused = { allowed: false, reason: "sso_domain" } as const;
  vi.mocked(getLegacyLoginDecision).mockResolvedValue(refused);
  vi.mocked(getLegacyLoginDecisionForUser).mockResolvedValue(refused);
}

/** Captures what a promise rejects with. */
async function rejectionOf(promise: Promise<unknown>) {
  return promise.then(
    () => {
      throw new Error("expected a rejection");
    },
    (cause: unknown) => cause
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  supabaseMocks.signUp.mockResolvedValue({
    data: { user: { id: "user-1" } },
    error: null,
  });
  vi.mocked(getLegacyLoginDecision).mockResolvedValue({ allowed: true });
  vi.mocked(getLegacyLoginDecisionForUser).mockResolvedValue({ allowed: true });
  supabaseMocks.signInWithPassword.mockResolvedValue({
    data: { session: SUPABASE_SESSION },
    error: null,
  });
  supabaseMocks.signInWithOtp.mockResolvedValue({ error: null });
  supabaseMocks.admin.generateLink.mockResolvedValue({
    data: {
      properties: { hashed_token: "hashed-token", email_otp: "123456" },
    },
    error: null,
  });
  supabaseMocks.verifyOtp.mockResolvedValue({
    data: { session: SUPABASE_SESSION },
    error: null,
  });
  supabaseMocks.admin.signOut.mockResolvedValue({ data: null, error: null });
  dbMocks.$executeRaw.mockResolvedValue(1);
  dbMocks.$queryRaw.mockResolvedValue([]);
});

describe("validateSession", () => {
  it("accepts an active refresh token only when it belongs to the cookie user", async () => {
    dbMocks.$queryRaw.mockResolvedValue([{ id: "session-1", revoked: false }]);

    await expect(validateSession("refresh-token", "user-1")).resolves.toBe(
      true
    );

    const [sql, token, userId] = dbMocks.$queryRaw.mock.calls[0];
    expect((sql as TemplateStringsArray).join("?")).toContain(
      "user_id::text ="
    );
    expect(token).toBe("refresh-token");
    expect(userId).toBe("user-1");
  });

  it.each([
    { scenario: "different user", result: [], userId: "user-2" },
    { scenario: "revoked token", result: [], userId: "user-1" },
    { scenario: "missing token", result: [], userId: "user-1" },
  ])("rejects a $scenario", async ({ result, userId }) => {
    dbMocks.$queryRaw.mockResolvedValue(result);
    await expect(validateSession("refresh-token", userId)).resolves.toBe(false);
  });

  it("fails closed when the database check fails", async () => {
    dbMocks.$queryRaw.mockRejectedValue(new Error("database unavailable"));
    await expect(validateSession("refresh-token", "user-1")).resolves.toBe(
      false
    );
  });

  it("fails closed when either identity value is missing", async () => {
    await expect(validateSession("", "user-1")).resolves.toBe(false);
    await expect(validateSession("refresh-token", "")).resolves.toBe(false);
    expect(dbMocks.$queryRaw).not.toHaveBeenCalled();
  });
});

describe("revokeSession", () => {
  it("revokes only the browser session using Supabase local scope", async () => {
    await revokeSession("access-token");
    expect(supabaseMocks.admin.signOut).toHaveBeenCalledWith(
      "access-token",
      "local"
    );
  });

  it("does not throw when server-side revocation fails", async () => {
    const loggerError = vi.spyOn(Logger, "error").mockImplementation(() => {});
    supabaseMocks.admin.signOut.mockResolvedValue({
      data: null,
      error: new AuthApiError("session not found", 404, "session_not_found"),
    });
    await expect(revokeSession("access-token")).resolves.toBeUndefined();
    expect(loggerError).toHaveBeenCalledOnce();
    expect(JSON.stringify(loggerError.mock.calls)).not.toContain(
      "access-token"
    );
    loggerError.mockRestore();
  });
});

describe("endSessionByRefreshToken", () => {
  it("ends only the session found through this browser's refresh token", async () => {
    await endSessionByRefreshToken("refresh-token");

    const [sql, refreshToken] = dbMocks.$executeRaw.mock.calls[0];
    const statement = (sql as TemplateStringsArray).join("?");
    expect(statement).toContain("DELETE FROM auth.sessions");
    expect(statement).toContain("SELECT session_id FROM auth.refresh_tokens");
    expect(statement).toContain("WHERE token = ?");
    expect(statement).not.toContain("WHERE user_id");
    expect(refreshToken).toBe("refresh-token");
  });

  it("rejects the old browser token after session deletion", async () => {
    dbMocks.$queryRaw
      .mockResolvedValueOnce([{ id: "session-1", revoked: false }])
      .mockResolvedValueOnce([]);

    await expect(validateSession("refresh-token", "user-1")).resolves.toBe(
      true
    );
    await endSessionByRefreshToken("refresh-token");
    await expect(validateSession("refresh-token", "user-1")).resolves.toBe(
      false
    );

    expect(dbMocks.$executeRaw).toHaveBeenCalledOnce();
  });

  it("logs a generic failure without the refresh token and still resolves", async () => {
    const loggerError = vi.spyOn(Logger, "error").mockImplementation(() => {});
    dbMocks.$executeRaw.mockRejectedValue(new Error("query failed"));

    await expect(
      endSessionByRefreshToken("refresh-token-secret")
    ).resolves.toBeUndefined();

    expect(loggerError).toHaveBeenCalledOnce();
    expect(JSON.stringify(loggerError.mock.calls)).not.toContain(
      "refresh-token-secret"
    );
    expect(loggerError.mock.calls[0][0]).toMatchObject({
      message: "Failed to end the current Supabase Auth session on logout.",
      cause: null,
    });
    loggerError.mockRestore();
  });
});

describe("signUpWithEmailPass", () => {
  it("uses Shelf Supabase signup and carries the IOIO signup names as auth metadata", async () => {
    await signUpWithEmailPass(EMAIL, "password123", {
      firstName: "Jane",
      lastName: "Doe",
    });

    expect(supabaseMocks.signUp).toHaveBeenCalledWith({
      email: EMAIL,
      password: "password123",
      options: {
        data: {
          signup_method: "email-password",
          firstName: "Jane",
          lastName: "Doe",
        },
      },
    });
  });
});

describe("signInWithEmail", () => {
  it("gives a wrong password the generic error without asking the decision", async () => {
    supabaseMocks.signInWithPassword.mockResolvedValue({
      data: { session: null, user: null },
      error: new AuthApiError(
        "Invalid login credentials",
        400,
        "invalid_credentials"
      ),
    });
    givenRefused();

    await expect(
      signInWithEmail(EMAIL, "wrong-password")
    ).rejects.toMatchObject({
      message: INVALID_CREDENTIALS_MESSAGE,
      shouldBeCaptured: false,
    });
    expect(getLegacyLoginDecisionForUser).not.toHaveBeenCalled();
    expect(supabaseMocks.admin.signOut).not.toHaveBeenCalled();
  });

  it("revokes the new session and refuses with a 403 when the right password belongs to a refused address", async () => {
    givenRefused();

    await expect(signInWithEmail(EMAIL, "password123")).rejects.toMatchObject({
      status: 403,
      title: "Single sign-on required",
      message:
        "This email address signs in with single sign-on. Please use Login with SSO.",
      shouldBeCaptured: false,
    });
    expect(getLegacyLoginDecisionForUser).toHaveBeenCalledWith(
      AUTHENTICATED_DECISION_ARGS
    );
    expect(getLegacyLoginDecision).not.toHaveBeenCalled();
    expect(supabaseMocks.admin.signOut).toHaveBeenCalledWith("access", "local");
  });

  it("still refuses when revoking the session fails", async () => {
    givenRefused();
    supabaseMocks.admin.signOut.mockResolvedValue({
      data: null,
      error: new AuthApiError("session not found", 404, "session_not_found"),
    });

    await expect(signInWithEmail(EMAIL, "password123")).rejects.toMatchObject({
      status: 403,
    });
  });

  it("revokes the new session when the decision cannot be made", async () => {
    vi.mocked(getLegacyLoginDecisionForUser).mockRejectedValue(
      new Error("database unavailable")
    );

    await expect(signInWithEmail(EMAIL, "password123")).rejects.toBeDefined();
    expect(supabaseMocks.admin.signOut).toHaveBeenCalledWith("access", "local");
  });

  it("signs in an allowed address", async () => {
    const session = await signInWithEmail(EMAIL, "password123");

    expect(supabaseMocks.signInWithPassword).toHaveBeenCalledWith({
      email: EMAIL,
      password: "password123",
    });
    expect(getLegacyLoginDecisionForUser).toHaveBeenCalledWith(
      AUTHENTICATED_DECISION_ARGS
    );
    expect(supabaseMocks.admin.signOut).not.toHaveBeenCalled();
    expect(session).toMatchObject({
      userId: "user-1",
      email: EMAIL,
      accessToken: "access",
    });
  });
});

describe("sendOTP", () => {
  it("sends nothing to a refused address and returns as a send does", async () => {
    givenRefused();

    await expect(sendOTP(EMAIL)).resolves.toBeUndefined();
    expect(supabaseMocks.signInWithOtp).not.toHaveBeenCalled();
  });

  it("sends a code to an allowed address", async () => {
    await expect(sendOTP(EMAIL)).resolves.toBeUndefined();

    expect(getLegacyLoginDecision).toHaveBeenCalledWith(EMAIL);
    expect(supabaseMocks.signInWithOtp).toHaveBeenCalledWith(
      expect.objectContaining({ email: EMAIL })
    );
  });
});

describe("sendResetPasswordLink", () => {
  it("sends nothing to a refused address and returns as a send does", async () => {
    givenRefused();

    await expect(sendResetPasswordLink(EMAIL)).resolves.toBeUndefined();
    expect(supabaseMocks.admin.generateLink).not.toHaveBeenCalled();
  });

  it("sends a Supabase recovery link and code to an allowed address", async () => {
    await expect(sendResetPasswordLink(EMAIL)).resolves.toBeUndefined();

    expect(getLegacyLoginDecision).toHaveBeenCalledWith(EMAIL);
    expect(supabaseMocks.admin.generateLink).toHaveBeenCalledWith({
      type: "recovery",
      email: EMAIL,
    });
    expect(mockSendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: EMAIL,
        subject: "Reset your IOIO Lab password",
        text: expect.stringMatching(/token_hash=hashed-token.*123456/),
      })
    );
  });
});

describe("verifyOtpAndSignin", () => {
  /** The fields of a ShelfError a caller can observe. */
  function observable(error: unknown) {
    const { message, status, title, label, shouldBeCaptured, additionalData } =
      error as Record<string, unknown>;
    return { message, status, title, label, shouldBeCaptured, additionalData };
  }

  it("gives a wrong code the invalid-code error without asking the decision", async () => {
    supabaseMocks.verifyOtp.mockResolvedValue({
      data: { session: null, user: null },
      error: new AuthApiError(INVALID_OTP_MESSAGE, 403, "otp_expired"),
    });

    await expect(verifyOtpAndSignin(EMAIL, "000000")).rejects.toMatchObject({
      message: INVALID_OTP_MESSAGE,
      shouldBeCaptured: false,
    });
    expect(getLegacyLoginDecisionForUser).not.toHaveBeenCalled();
  });

  it("revokes the session and answers a refused address exactly as a wrong code", async () => {
    supabaseMocks.verifyOtp.mockResolvedValueOnce({
      data: { session: null, user: null },
      error: new AuthApiError(INVALID_OTP_MESSAGE, 403, "otp_expired"),
    });
    const wrongCode = await rejectionOf(verifyOtpAndSignin(EMAIL, "000000"));

    givenRefused();
    const refused = await rejectionOf(verifyOtpAndSignin(EMAIL, "123456"));

    expect(supabaseMocks.admin.signOut).toHaveBeenCalledWith("access", "local");
    expect(observable(refused)).toEqual(observable(wrongCode));
  });

  it("verifies the code and signs in an allowed address", async () => {
    const session = await verifyOtpAndSignin(EMAIL, "123456");

    expect(supabaseMocks.verifyOtp).toHaveBeenCalledWith({
      email: EMAIL,
      token: "123456",
      type: "email",
    });
    expect(getLegacyLoginDecisionForUser).toHaveBeenCalledWith(
      AUTHENTICATED_DECISION_ARGS
    );
    expect(supabaseMocks.admin.signOut).not.toHaveBeenCalled();
    expect(session).toMatchObject({ userId: "user-1", email: EMAIL });
  });

  it("returns signup names from the verified Supabase session metadata", async () => {
    supabaseMocks.verifyOtp.mockResolvedValueOnce({
      data: {
        session: {
          ...SUPABASE_SESSION,
          user: {
            ...SUPABASE_SESSION.user,
            user_metadata: { firstName: "Jane", lastName: "Doe" },
          },
        },
      },
      error: null,
    } as never);

    await expect(verifyOtpAndSignin(EMAIL, "123456")).resolves.toMatchObject({
      signupProfile: { firstName: "Jane", lastName: "Doe" },
    });
    expect(supabaseMocks.verifyOtp).toHaveBeenCalledWith({
      email: EMAIL,
      token: "123456",
      type: "email",
    });
  });
});

describe("revokeAllSessions", () => {
  it("signs the user out of every session", async () => {
    await revokeAllSessions("access");

    expect(supabaseMocks.admin.signOut).toHaveBeenCalledWith(
      "access",
      "global"
    );
  });

  it("does not throw when Supabase refuses the sign-out", async () => {
    supabaseMocks.admin.signOut.mockResolvedValue({
      data: null,
      error: new AuthApiError("session not found", 404, "session_not_found"),
    });

    await expect(revokeAllSessions("access")).resolves.toBeUndefined();
  });
});
