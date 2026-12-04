// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  work: vi.fn(),
  customerHasPaymentMethod: vi.fn(),
  retrieveSubscription: vi.fn(),
  auditTrialEmail: vi.fn(),
  barcodeTrialEmail: vi.fn(),
}));

// why: queued trial jobs are exercised without connecting to Stripe or SMTP.
vi.mock("~/utils/stripe.server", () => ({
  premiumIsEnabled: false,
  customerHasPaymentMethod: mocks.customerHasPaymentMethod,
  stripe: { subscriptions: { retrieve: mocks.retrieveSubscription } },
}));
vi.mock("~/utils/scheduler.server", () => ({
  QueueNames: { addonTrialQueue: "addon-trial-queue" },
  scheduler: { work: mocks.work },
}));
vi.mock("~/emails/stripe/audit-trial-ends-tomorrow", () => ({
  sendAuditTrialEndsTomorrowEmail: mocks.auditTrialEmail,
}));
vi.mock("~/emails/stripe/barcode-trial-ends-tomorrow", () => ({
  sendBarcodeTrialEndsTomorrowEmail: mocks.barcodeTrialEmail,
}));
vi.mock("~/utils/date-format.server", () => ({
  resolveUserFormatPrefsById: vi.fn(),
}));

import { registerAddonTrialWorkers } from "./worker.server";

describe("disabled IOIO add-on trial worker", () => {
  beforeEach(() => vi.clearAllMocks());

  it("consumes old queued jobs without sending Stripe trial notifications", async () => {
    await registerAddonTrialWorkers();
    const handler = mocks.work.mock.calls[0][2];

    await handler({
      id: "job-1",
      data: {
        addonType: "audits",
        userId: "user-1",
        email: "user@example.test",
        firstName: "Alex",
        customerId: "cus-1",
        subscriptionId: "sub-1",
        trialEndDate: "2026-09-25T00:00:00.000Z",
      },
    } as never);

    expect(mocks.customerHasPaymentMethod).not.toHaveBeenCalled();
    expect(mocks.retrieveSubscription).not.toHaveBeenCalled();
    expect(mocks.auditTrialEmail).not.toHaveBeenCalled();
    expect(mocks.barcodeTrialEmail).not.toHaveBeenCalled();
  });
});
