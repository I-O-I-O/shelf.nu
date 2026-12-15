ALTER TABLE "Location"
ADD COLUMN "ioioBorrowApprovalPolicyKey" TEXT;

COMMENT ON COLUMN "Location"."ioioBorrowApprovalPolicyKey" IS
'Stable IOIO borrowing policy identity for a restricted location root; descendants inherit it through Location.parentId.';

-- Resolve existing IOIO policy roots once, then use their persisted location
-- identity at runtime. Restrict the backfill to IOIO Team workspaces so Shelf
-- customers with similarly named locations are unaffected.
UPDATE "Location" AS location
SET "ioioBorrowApprovalPolicyKey" = CASE
  WHEN lower(btrim(location."name")) = 'soldering'
    OR lower(btrim(location."name")) = 'soldering room'
    THEN 'SOLDERING'
  ELSE 'STORAGE_ROOM'
END
FROM "Organization" AS organization
WHERE location."organizationId" = organization."id"
  AND organization."type" = 'TEAM'
  AND lower(organization."name") LIKE 'ioio%'
  AND (
    lower(btrim(location."name")) = 'storage room'
    OR lower(btrim(location."name")) ~ '^storage room[[:space:]]*[-–—][[:space:]]*b[0-9]+$'
    OR lower(btrim(location."name")) IN ('soldering', 'soldering room')
  );
