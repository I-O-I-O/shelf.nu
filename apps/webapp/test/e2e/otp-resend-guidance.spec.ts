import { expect, test } from "@playwright/test";

const guidance =
  "Didn't receive the email? Check your spam folder or resend it.";

test("OTP resend guidance wraps on mobile and remains visible on desktop", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/otp?email=student%40example.com&mode=login", {
    waitUntil: "domcontentloaded",
  });

  const resendButton = page.getByRole("button", { name: "resend it" });
  const guidanceText = page.locator("p").filter({ hasText: guidance });
  await expect(resendButton).toBeVisible();
  const mobileLayout = await guidanceText.evaluate((paragraph) => {
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    const lineTops = new Set(
      Array.from(range.getClientRects()).map((rect) => Math.round(rect.top))
    );

    return {
      lineCount: lineTops.size,
      hasHorizontalOverflow: paragraph.scrollWidth > paragraph.clientWidth,
    };
  });
  expect(mobileLayout.lineCount).toBeGreaterThan(1);
  expect(mobileLayout.hasHorizontalOverflow).toBe(false);

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(resendButton).toBeVisible();
});
