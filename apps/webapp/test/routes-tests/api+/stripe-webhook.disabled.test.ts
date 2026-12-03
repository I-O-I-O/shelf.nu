import type { ActionFunctionArgs } from "react-router";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  constructVerifiedWebhookEvent: vi.fn(),
  handler: vi.fn(),
}));

// why: the test verifies the disabled billing boundary before any webhook or Stripe side effects.
vi.mock("~/utils/stripe.server", () => ({ premiumIsEnabled: false }));
vi.mock("~/modules/stripe-webhook/helpers.server", () => ({
  constructVerifiedWebhookEvent: mocks.constructVerifiedWebhookEvent,
  PaymentMethodWithoutCustomerResponse: class extends Error {},
}));
vi.mock("~/modules/stripe-webhook/handlers.server", () => ({
  handleCheckoutCompleted: mocks.handler,
  handleInvoiceOverdue: mocks.handler,
  handleInvoicePaid: mocks.handler,
  handleInvoicePaymentFailed: mocks.handler,
  handleInvoiceResolved: mocks.handler,
  handlePaymentMethodAttached: mocks.handler,
  handlePaymentMethodDetached: mocks.handler,
  handleSubscriptionCreated: mocks.handler,
  handleSubscriptionDeleted: mocks.handler,
  handleSubscriptionPaused: mocks.handler,
  handleSubscriptionUpdated: mocks.handler,
  handleTrialWillEnd: mocks.handler,
}));

import { action } from "~/routes/api+/stripe-webhook";

describe("disabled IOIO Stripe webhook", () => {
  it("rejects billing and trial email events without parsing or processing them", async () => {
    const response = await action({
      request: new Request("https://ioio.example.test/api/stripe-webhook", {
        method: "POST",
        body: "not parsed",
      }),
    } as ActionFunctionArgs);

    expect(response.status).toBe(404);
    expect(mocks.constructVerifiedWebhookEvent).not.toHaveBeenCalled();
    expect(mocks.handler).not.toHaveBeenCalled();
  });
});
