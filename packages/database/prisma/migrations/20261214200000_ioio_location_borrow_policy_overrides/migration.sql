-- Null means the equipment inherits IOIO's defaults from a restricted
-- Storage Room or Soldering location. True/false records a staff override.
-- Existing enabled settings remain effective through the legacy setting
-- columns; legacy false/off values in restricted locations inherit defaults.
ALTER TABLE "Asset"
  ADD COLUMN "ioioBorrowApprovalOverride" BOOLEAN,
  ADD COLUMN "ioioStaffPreparationOverride" BOOLEAN,
  ADD COLUMN "ioioReturnInspectionOverride" BOOLEAN;

COMMENT ON COLUMN "Asset"."ioioBorrowApprovalOverride" IS
  'IOIO staff override for location-default borrowing approval; NULL inherits the location policy.';

COMMENT ON COLUMN "Asset"."ioioStaffPreparationOverride" IS
  'IOIO staff override for location-default preparation; NULL inherits the location policy.';

COMMENT ON COLUMN "Asset"."ioioReturnInspectionOverride" IS
  'IOIO staff override for location-default return inspection; NULL inherits the location policy.';
