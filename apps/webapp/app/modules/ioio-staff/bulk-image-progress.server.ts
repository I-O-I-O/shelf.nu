import { z } from "zod";

// The clock starts on the first claim, including time spent waiting on retries.
export const PRODUCT_IMAGE_BUDGET_MS = 180_000;
export const PRODUCT_IMAGE_STAGE_MS = 70_000;

export const imageActivitySchema = z.object({
  phase: z.enum(["searching", "validating", "downloading", "saving"]),
  provider: z
    .enum(["workspace", "catalogues", "commons", "openverse", "claude"])
    .optional(),
});

export type ImageActivity = z.infer<typeof imageActivitySchema>;
export type ImagePhase = ImageActivity["phase"];

export const savedImageSchema = z.object({
  id: z.string(),
  path: z.string(),
  assetId: z.string().optional(),
  thumbnailPath: z.string().optional(),
  variant: z.enum(["thumbnail", "model-thumbnail"]).optional(),
});

export function imageFailureReason(code: string | null) {
  switch (code) {
    case "PRODUCT_TIME_LIMIT":
      return "Time limit reached";
    case "PROVIDER_QUOTA":
      return "Search provider quota reached";
    case "NO_PRODUCT_IDENTITY":
      return "Product identity could not be established";
    case "IMAGE_IDENTITY_UNCERTAIN":
      return "Available images could not be matched reliably";
    case "IMAGE_REUSE_UNCONFIRMED":
      return "Image reuse permission could not be confirmed";
    case "IMAGE_VALIDATION_FAILED":
      return "The image could not be downloaded or validated";
    case "SOURCE_OR_STORAGE_UNAVAILABLE":
      return "An image source or storage was unavailable";
    case "ACCESS_CHANGED":
      return "Workspace access changed";
    default:
      return "No verified, permitted image found";
  }
}
