import { describe, expect, it } from "vitest";
import { assetAdvancedSettingsSchema } from "./advanced-settings";

describe("asset advanced settings", () => {
  it("keeps the existing return handling default", () => {
    expect(assetAdvancedSettingsSchema.parse({}).returnHandling).toBe(
      "RETURN_TO_STORAGE"
    );
  });
});
