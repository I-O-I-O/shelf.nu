-- IOIO's existing Soldering area uses the room-code suffix in its name.
-- Persist its policy key once so runtime enforcement can rely on the location
-- identity and parent hierarchy rather than display-name matching.
UPDATE "Location" AS location
SET "ioioBorrowApprovalPolicyKey" = 'SOLDERING'
FROM "Organization" AS organization
WHERE location."organizationId" = organization."id"
  AND organization."type" = 'TEAM'
  AND lower(organization."name") LIKE 'ioio%'
  AND (
    lower(btrim(location."name")) IN ('soldering', 'soldering room')
    OR lower(btrim(location."name")) ~ '^soldering room[[:space:]]*[-–—][[:space:]]*b[0-9]+$'
  );
