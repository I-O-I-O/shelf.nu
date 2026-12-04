import { describe, expect, it } from "vitest";
import { config } from "./shelf.config";

describe("IOIO Shelf configuration", () => {
  it("keeps Shelf billing and Stripe trial flows disabled", () => {
    expect(config.enablePremiumFeatures).toBe(false);
  });
});
