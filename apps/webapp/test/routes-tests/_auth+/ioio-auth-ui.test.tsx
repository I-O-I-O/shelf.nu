import { cleanup, render, screen } from "@testing-library/react";
import { createRoutesStub } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ioioBrand } from "~/config/ioio-brand";
import Join from "~/routes/_auth+/join";
import Login from "~/routes/_auth+/login";
import StudentAccountPrivacy from "~/routes/_auth+/student-account-privacy";

// why: these tests render only the auth presentation; server services and
// Prisma are covered by their own action/service tests and are not called.
vi.mock("~/database/db.server", () => ({ db: {} }));
vi.mock("~/modules/auth/service.server", () => ({
  INVALID_CREDENTIALS_MESSAGE: "Incorrect email or password",
  signInWithEmail: vi.fn(),
  signUpWithEmailPass: vi.fn(),
}));
vi.mock("~/modules/auth/sso-enforcement.server", () => ({
  isSsoDomainEmail: vi.fn(),
}));
vi.mock("~/modules/ioio/initial-team.server", () => ({
  ensureInitialIoioTeamForUser: vi.fn(),
}));
vi.mock("~/modules/organization/context.server", () => ({
  getSelectedOrganization: vi.fn(),
  setSelectedOrganizationIdCookie: vi.fn(),
}));
vi.mock("~/modules/signup-intent/cookie.server", () => ({
  clearSignupIntentHeaders: vi.fn(),
  readSignupIntent: vi.fn(),
  refreshSignupIntentHeaders: vi.fn(),
  signupIntentHeaders: vi.fn(),
}));
vi.mock("~/modules/user/service.server", () => ({
  findUserByEmail: vi.fn(),
}));
vi.mock("~/utils/sso.server", () => ({
  validateNonSSOSignup: vi.fn(),
}));

afterEach(() => cleanup());

function renderLogin() {
  const Stub = createRoutesStub([
    {
      path: "/",
      Component: Login,
      loader: () => ({ title: "Welcome back" }),
      HydrateFallback: () => <div>Loading login...</div>,
    },
  ]);
  render(<Stub initialEntries={["/"]} />);
}

function renderJoin() {
  const Stub = createRoutesStub([
    {
      path: "/join",
      Component: Join,
      loader: () => ({ signupIntent: null }),
      HydrateFallback: () => <div>Loading signup...</div>,
    },
  ]);
  render(<Stub initialEntries={["/join"]} />);
}

function renderStudentAccountPrivacy() {
  const Stub = createRoutesStub([
    {
      path: "/student-account-privacy",
      Component: StudentAccountPrivacy,
    },
  ]);
  render(<Stub initialEntries={["/student-account-privacy"]} />);
}

describe("IOIO authentication presentation", () => {
  it("shows only email and password login with the IOIO primary action and signup link", async () => {
    renderLogin();

    expect(
      await screen.findByPlaceholderText("student@example.com")
    ).toBeTruthy();
    expect(screen.getByLabelText("Password")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Show password" })).toBeTruthy();
    expect(screen.queryByText(/One Time Password/i)).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Continue with OTP/i })
    ).toBeNull();

    const loginButton = screen.getByRole("button", { name: "Log in" });
    expect(loginButton).toHaveClass("bg-primary-600");
    expect(ioioBrand[600]).toBe("#E4032E");
    expect(screen.getByRole("link", { name: "Sign up" })).toHaveAttribute(
      "href",
      "/join"
    );
    expect(screen.getByText(/Don.t have an account\?/i)).toBeTruthy();
  });

  it("shows the IOIO signup fields with the IOIO primary action and login link", async () => {
    renderJoin();

    expect(await screen.findByLabelText("First name")).toBeTruthy();
    expect(screen.getByLabelText("Last name")).toBeTruthy();
    expect(screen.getByPlaceholderText("student@example.com")).toBeTruthy();
    expect(screen.getByLabelText("Password")).toBeTruthy();
    expect(screen.getByLabelText("Confirm Password")).toBeTruthy();
    expect(screen.queryByText(/One Time Password/i)).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Sign up with OTP/i })
    ).toBeNull();

    const createAccountButton = screen.getByRole("button", {
      name: "Create account",
    });
    expect(createAccountButton).toHaveClass("bg-primary-600");
    expect(screen.getByRole("link", { name: "Log in" })).toHaveAttribute(
      "href",
      "/"
    );
    expect(screen.getByText(/Already have an account\?/i)).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Privacy information" })
    ).toHaveAttribute("href", "/student-account-privacy");
    expect(screen.queryByText(/accounts may be removed/i)).toBeNull();
  });

  it("keeps the inactivity policy in the privacy information", async () => {
    renderStudentAccountPrivacy();

    expect(
      await screen.findByText(
        /24 calendar months without authenticated activity/i
      )
    ).toBeTruthy();
    expect(
      screen.getByText(/approximately 23 months of inactivity/i)
    ).toBeTruthy();
    expect(screen.getByText(/Annual borrowing approval/i)).toBeTruthy();
  });
});
