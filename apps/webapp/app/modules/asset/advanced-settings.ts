import { z } from "zod";

export const ASSET_RETURN_HANDLING = {
  RETURN_TO_STORAGE: "RETURN_TO_STORAGE",
  RETURN_TO_RETURN_ZONE: "RETURN_TO_RETURN_ZONE",
} as const;

/** The same form validation for Inventory and Kit member settings. */
export const assetAdvancedSettingsSchema = z.object({
  unitOfMeasure: z
    .string()
    .optional()
    .refine(
      (v) => !v || !/{%|%}/.test(v),
      "Unit of measure may not contain Markdoc syntax (`{%` / `%}`)"
    ),
  requiresBorrowApproval: z
    .string()
    .optional()
    .transform((value) => value === "true"),
  ioioBorrowApprovalOverride: z
    .enum(["true", "false"])
    .optional()
    .transform((value) => (value === undefined ? undefined : value === "true")),
  requiresStaffPreparation: z
    .string()
    .optional()
    .transform((value) => value === "true"),
  ioioStaffPreparationOverride: z
    .enum(["true", "false"])
    .optional()
    .transform((value) => (value === undefined ? undefined : value === "true")),
  ioioReturnInspectionOverride: z
    .enum(["true", "false"])
    .optional()
    .transform((value) => (value === undefined ? undefined : value === "true")),
  requiresReturnPhoto: z
    .string()
    .optional()
    .transform((value) => value === "true"),
  returnHandling: z
    .enum([
      ASSET_RETURN_HANDLING.RETURN_TO_STORAGE,
      ASSET_RETURN_HANDLING.RETURN_TO_RETURN_ZONE,
    ])
    .default(ASSET_RETURN_HANDLING.RETURN_TO_STORAGE),
});
