import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import PasswordInput from "./password-input";

describe("PasswordInput visibility control", () => {
  it("can be reached and toggled with the keyboard", async () => {
    const user = userEvent.setup();
    render(<PasswordInput label="Password" name="password" />);

    const password = screen.getByLabelText("Password");
    const showPassword = screen.getByRole("button", { name: "Show password" });

    expect(password).toHaveAttribute("type", "password");
    expect(password).toHaveClass("pr-12");
    expect(showPassword).toHaveAttribute("type", "button");
    expect(showPassword).toHaveClass(
      "absolute",
      "right-1",
      "top-[27px]",
      "size-10",
      "border-0",
      "bg-transparent",
      "p-0"
    );
    expect(showPassword.querySelector("svg")).toHaveClass("size-[18px]");

    await user.tab();
    expect(password).toHaveFocus();
    await user.tab();
    expect(showPassword).toHaveFocus();
    await user.keyboard("{Enter}");

    expect(password).toHaveAttribute("type", "text");
    const hidePassword = screen.getByRole("button", { name: "Hide password" });
    expect(hidePassword).toHaveAttribute("aria-pressed", "true");
    expect(hidePassword.querySelector("path")).toHaveAttribute(
      "stroke",
      "currentColor"
    );

    await user.click(hidePassword);
    expect(password).toHaveAttribute("type", "password");
    expect(
      screen.getByRole("button", { name: "Show password" })
    ).toHaveAttribute("aria-pressed", "false");
  });
});
