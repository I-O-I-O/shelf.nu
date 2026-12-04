import { expect, test } from "@playwright/test";

const registrationViewports = [
  { width: 320, height: 568, label: "320 × 568 mobile" },
  { width: 375, height: 667, label: "375 × 667 compact phone" },
  { width: 390, height: 844, label: "390 × 844 phone" },
  { width: 430, height: 932, label: "430 × 932 large phone" },
  { width: 768, height: 1024, label: "768 × 1024 tablet" },
  { width: 1280, height: 720, label: "1280 × 720 laptop" },
  { width: 1440, height: 900, label: "1440 × 900 desktop" },
  { width: 1920, height: 1080, label: "1920 × 1080 desktop" },
  // Browser zoom reduces the effective CSS viewport. These sizes cover the
  // resulting 125%, 150%, and 200% layouts without changing field dimensions.
  { width: 1024, height: 720, label: "125% zoom effective viewport" },
  { width: 853, height: 720, label: "150% zoom effective viewport" },
  { width: 640, height: 720, label: "200% zoom effective viewport" },
  { width: 568, height: 320, label: "320 × 568 landscape phone" },
];

for (const viewport of registrationViewports) {
  test(`registration remains scrollable at ${viewport.label}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.goto("/join");

    await expect(
      page.getByRole("heading", { name: "Create an account" })
    ).toBeVisible();
    await expect(page.locator("html")).not.toHaveClass(/overflow-hidden/);
    await expect(page.getByLabel("First name")).toBeVisible();
    await expect(page.getByLabel("Last name")).toBeVisible();
    await expect(page.getByLabel("Email address")).toBeVisible();

    const firstPassword = page.locator('[name="password"]');
    const confirmPassword = page.locator('[name="confirmPassword"]');
    const submit = page.getByRole("button", { name: "Create account" });

    await expect(firstPassword).toHaveAttribute("autocomplete", "new-password");
    await expect(confirmPassword).toHaveAttribute(
      "autocomplete",
      "new-password"
    );
    await expect(
      page.getByRole("link", { name: "Privacy information" })
    ).toBeVisible();
    await expect(page.getByText(/accounts may be removed/i)).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Log in" })).toBeVisible();

    for (const control of [firstPassword, confirmPassword, submit]) {
      await control.scrollIntoViewIfNeeded();
      await expect(control).toBeInViewport();
    }

    const pageBounds = await page.evaluate(() => ({
      clientWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
      overflowY: getComputedStyle(document.documentElement).overflowY,
    }));
    expect(pageBounds.scrollWidth).toBeLessThanOrEqual(pageBounds.clientWidth);
    expect(pageBounds.overflowY).not.toBe("hidden");
  });
}

test("focused confirmation field remains reachable when the mobile viewport shrinks", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/join");

  const confirmPassword = page.locator('[name="confirmPassword"]');
  await confirmPassword.focus();
  // A mobile keyboard reduces the visual area. Resizing the emulated viewport
  // verifies the page can scroll the focused control above that occlusion.
  await page.setViewportSize({ width: 320, height: 320 });
  await confirmPassword.scrollIntoViewIfNeeded();
  await expect(confirmPassword).toBeFocused();
  await expect(confirmPassword).toBeInViewport();
  await page
    .getByRole("button", { name: "Create account" })
    .scrollIntoViewIfNeeded();
  await expect(
    page.getByRole("button", { name: "Create account" })
  ).toBeInViewport();
});

test("confirmation validation stays visible and does not hide the submit button", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  let postCount = 0;
  page.on("request", (request) => {
    if (request.method() === "POST") postCount += 1;
  });
  await page.goto("/join");

  await page.getByLabel("First name").fill("Test");
  await page.getByLabel("Last name").fill("Student");
  await page.getByLabel("Email address").fill("student@example.com");
  await page.locator('[name="password"]').fill("Example-password-123!");
  await page
    .locator('[name="confirmPassword"]')
    .fill("Different-password-456!");
  await page.getByRole("button", { name: "Create account" }).click();

  const validation = page.getByText(
    "Password and confirm password must match",
    { exact: true }
  );
  await expect(validation).toBeVisible();
  await validation.scrollIntoViewIfNeeded();
  await expect(validation).toBeInViewport();
  const submit = page.getByRole("button", { name: "Create account" });
  await submit.scrollIntoViewIfNeeded();
  await expect(submit).toBeInViewport();
  expect(postCount).toBe(0);
});

test("password visibility controls work with keyboard navigation", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/join");

  const password = page.locator('[name="password"]');
  const showPassword = page
    .getByRole("button", { name: "Show password" })
    .first();
  await showPassword.focus();
  await expect(showPassword).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(password).toHaveAttribute("type", "text");

  const hidePassword = page
    .getByRole("button", { name: "Hide password" })
    .first();
  await expect(hidePassword).toHaveAttribute("aria-pressed", "true");
  await hidePassword.focus();
  await page.keyboard.press("Space");
  await expect(password).toHaveAttribute("type", "password");
});

test("password visibility controls stay compact and do not shift the field", async ({
  page,
}) => {
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    for (const [path, fieldNames] of [
      ["/join", ["password", "confirmPassword"]],
      ["/login", ["password"]],
    ] as const) {
      await page.goto(path);
      for (const [fieldIndex, fieldName] of fieldNames.entries()) {
        const input = page.locator(`[name="${fieldName}"]`);
        const showButton = page
          .getByRole("button", { name: /^(Show|Hide) password$/ })
          .nth(fieldIndex);
        const initialField = await input.boundingBox();
        const buttonBox = await showButton.boundingBox();
        const iconBox = await showButton.locator("svg").boundingBox();

        expect(buttonBox?.width).toBe(40);
        expect(buttonBox?.height).toBe(40);
        expect(
          Math.abs(
            buttonBox!.y +
              buttonBox!.height / 2 -
              (initialField!.y + initialField!.height / 2)
          )
        ).toBeLessThanOrEqual(3);
        expect(iconBox?.width).toBe(18);
        expect(iconBox?.height).toBe(18);

        await showButton.click();
        await expect(input).toHaveAttribute("type", "text");
        expect(await input.boundingBox()).toEqual(initialField);
      }
    }
  }
});

test("login and password recovery use the scrollable authentication shell", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });

  for (const path of ["/login", "/forgot-password", "/otp?mode=login"]) {
    await page.goto(path);
    await expect(page.locator("html")).not.toHaveClass(/overflow-hidden/);

    const pageBounds = await page.evaluate(() => ({
      clientWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
    }));
    expect(pageBounds.scrollWidth).toBeLessThanOrEqual(pageBounds.clientWidth);
  }
});
