# IOIO Lab release preflight

This document records deployment checks for the featured equipment and
location-based borrowing settings. No production query has been run.
Run the preflight query below with a read-only production role before approving
any database changes.

## Featured products

The student catalogue pins Breadboard Kit and Grove Kit first by stable,
versioned importer identity keys. Those keys are hashes of the normalized
product identity and do not contain database IDs. Tests verify the identity
keys correspond to Breadboard Kit, then Grove Kit.

Staff can manage other featured products from **Staff Inventory → row actions**
using **Feature in student catalogue**, **Move earlier**, **Move later**, and
**Remove from featured**. The action is restricted to users with
`assetModel.update` in the active organization and writes the product model's
featured order. No local fixture ID or SQL is needed. The two pinned products
show **Fixed at top of student catalogue** when their inventory model carries
the corresponding stable identity. If a production Breadboard or Grove model
does not carry that identity, staff can still feature and order it through the
same menu, provided it has an AssetModel and the operator has permission.

The production records and permissions have not been inspected. During the
approved production verification, confirm the two models appear in Staff
Inventory and that the operator sees the feature actions or pinned indicator.
Then verify the student catalogue order is Breadboard Kit, Grove Kit, followed
by other recommendations. Do not copy fixture IDs or set values manually.

## Read-only location preflight

Run this before applying the location migrations. It mirrors their IOIO Team
workspace and Storage Room/Soldering name selectors, returns each matched root
and descendant path, reports ambiguous roots per organization and policy, and
counts inventory records and placed units. A null root row with a match count
of zero means no matching root was found. A match count above one needs review
before migration.

```sql
WITH RECURSIVE
expected(policy_key) AS (
  VALUES ('STORAGE_ROOM'::text), ('SOLDERING'::text)
),
root_candidates AS (
  SELECT
    o."id" AS organization_id,
    o."name" AS organization_name,
    l."id" AS root_id,
    l."name" AS root_name,
    CASE
      WHEN lower(btrim(l."name")) IN ('soldering', 'soldering room')
        OR lower(btrim(l."name")) ~ '^soldering room[[:space:]]*[-–—][[:space:]]*b[0-9]+$'
        THEN 'SOLDERING'
      ELSE 'STORAGE_ROOM'
    END AS policy_key
  FROM "Location" AS l
  JOIN "Organization" AS o ON o."id" = l."organizationId"
  WHERE o."type" = 'TEAM'
    AND lower(o."name") LIKE 'ioio%'
    AND (
      lower(btrim(l."name")) = 'storage room'
      OR lower(btrim(l."name")) ~ '^storage room[[:space:]]*[-–—][[:space:]]*b[0-9]+$'
      OR lower(btrim(l."name")) IN ('soldering', 'soldering room')
      OR lower(btrim(l."name")) ~ '^soldering room[[:space:]]*[-–—][[:space:]]*b[0-9]+$'
    )
),
root_audit AS (
  SELECT
    rc.*,
    count(*) OVER (
      PARTITION BY rc.organization_id, rc.policy_key
    ) AS candidate_roots_in_organization
  FROM root_candidates AS rc
),
location_tree AS (
  SELECT
    ra.policy_key,
    ra.organization_id,
    ra.organization_name,
    ra.root_id,
    ra.root_name,
    ra.candidate_roots_in_organization,
    ra.root_id AS location_id,
    ra.root_name AS location_name,
    0 AS depth,
    ARRAY[ra.root_id]::text[] AS id_path,
    ARRAY[ra.root_name]::text[] AS name_path
  FROM root_audit AS ra
  UNION ALL
  SELECT
    t.policy_key,
    t.organization_id,
    t.organization_name,
    t.root_id,
    t.root_name,
    t.candidate_roots_in_organization,
    child."id",
    child."name",
    t.depth + 1,
    t.id_path || child."id",
    t.name_path || child."name"
  FROM location_tree AS t
  JOIN "Location" AS child
    ON child."parentId" = t.location_id
   AND child."organizationId" = t.organization_id
  WHERE NOT child."id" = ANY(t.id_path)
),
inventory_by_location AS (
  SELECT
    t.root_id,
    t.location_id,
    count(DISTINCT a."id") AS inventory_records,
    coalesce(sum(al."quantity"), 0) AS placed_units
  FROM location_tree AS t
  LEFT JOIN "AssetLocation" AS al
    ON al."locationId" = t.location_id
   AND al."organizationId" = t.organization_id
  LEFT JOIN "Asset" AS a
    ON a."id" = al."assetId"
   AND a."organizationId" = t.organization_id
  GROUP BY t.root_id, t.location_id
)
SELECT
  e.policy_key,
  t.organization_id,
  t.organization_name,
  t.root_id,
  t.root_name,
  coalesce(t.candidate_roots_in_organization, 0) AS candidate_roots_in_organization,
  t.location_id,
  t.depth,
  t.name_path AS location_path,
  coalesce(i.inventory_records, 0) AS inventory_records,
  coalesce(i.placed_units, 0) AS placed_units
FROM expected AS e
LEFT JOIN location_tree AS t ON t.policy_key = e.policy_key
LEFT JOIN inventory_by_location AS i
  ON i.root_id = t.root_id
 AND i.location_id = t.location_id
ORDER BY e.policy_key, t.organization_name, t.root_id, t.depth, t.location_name;
```

This is a `SELECT` only. It deliberately does not assume the new policy column
exists. Resolve zero or ambiguous matches with the workspace operator before
proceeding; do not broaden the migration selector ad hoc during deployment.

## Approval defaults preflight

The fourth migration adds three nullable override columns and does not update
inventory rows. Before it is applied in production, run this read-only query
after the two location policy migrations. It counts equipment under persisted
Storage Room and Soldering roots, including descendants, and reports the
existing settings that will be interpreted by the application:

- Existing `true` approval/preparation and return-to-return-zone settings stay
  enabled.
- Legacy `false` approval/preparation and return-to-storage values under these
  roots inherit the location defaults (all three requirements enabled) until
  staff explicitly save an override.
- Equipment outside those roots keeps its current behavior.
- Existing bookings, loans, issue reports, and inventory quantities are not
  changed by the migration.

```sql
WITH RECURSIVE location_tree AS (
  SELECT
    l."id" AS root_id,
    l."name" AS root_name,
    l."organizationId" AS organization_id,
    l."id" AS location_id,
    l."name" AS location_name,
    l."ioioBorrowApprovalPolicyKey" AS policy_key,
    0 AS depth,
    ARRAY[l."id"]::text[] AS path
  FROM "Location" AS l
  WHERE l."ioioBorrowApprovalPolicyKey" IN ('STORAGE_ROOM', 'SOLDERING')
  UNION ALL
  SELECT
    t.root_id,
    t.root_name,
    t.organization_id,
    child."id",
    child."name",
    t.policy_key,
    t.depth + 1,
    t.path || child."id"
  FROM location_tree AS t
  JOIN "Location" AS child
    ON child."parentId" = t.location_id
   AND child."organizationId" = t.organization_id
  WHERE NOT child."id" = ANY(t.path)
),
affected AS (
  SELECT DISTINCT
    t.policy_key,
    t.root_id,
    t.root_name,
    t.organization_id,
    a."id" AS asset_id,
    a."title",
    a."requiresBorrowApproval",
    a."requiresStaffPreparation",
    a."returnHandling",
    a."availableToBook",
    a."status",
    a."quantity"
  FROM location_tree AS t
  JOIN "AssetLocation" AS al
    ON al."locationId" = t.location_id
   AND al."organizationId" = t.organization_id
  JOIN "Asset" AS a
    ON a."id" = al."assetId"
   AND a."organizationId" = t.organization_id
)
SELECT
  policy_key,
  organization_id,
  root_id,
  root_name,
  count(*) AS inventory_records,
  count(*) FILTER (WHERE "requiresBorrowApproval") AS approval_already_enabled,
  count(*) FILTER (WHERE NOT "requiresBorrowApproval") AS legacy_approval_off_to_inherit,
  count(*) FILTER (WHERE "requiresStaffPreparation") AS preparation_already_enabled,
  count(*) FILTER (WHERE NOT "requiresStaffPreparation") AS legacy_preparation_off_to_inherit,
  count(*) FILTER (WHERE "returnHandling" = 'RETURN_TO_RETURN_ZONE') AS inspection_already_enabled,
  count(*) FILTER (WHERE "returnHandling" = 'RETURN_TO_STORAGE') AS legacy_inspection_off_to_inherit,
  count(*) FILTER (WHERE NOT "availableToBook") AS currently_unavailable,
  sum(coalesce("quantity", 1)) AS recorded_units
FROM affected
GROUP BY policy_key, organization_id, root_id, root_name
ORDER BY policy_key, organization_id, root_name;
```

Review the counts with the IOIO workspace owner before proceeding. This query
is read-only and has not been run against production.

## Production migration order and verification

The four release migrations are additive/backfill-only and must run in this
order after the existing baseline:

1. `20261214120000_ioio_asset_model_featured_order` — add nullable
   `AssetModel.ioioFeaturedOrder`.
2. `20261214170000_ioio_location_borrow_approval_policy` — add nullable
   `Location.ioioBorrowApprovalPolicyKey`, document its meaning, and initialize
   matching Storage Room and exact Soldering roots.
3. `20261214180000_ioio_soldering_location_policy_backfill` — initialize
   Soldering roots with room-code suffixes.
4. `20261214200000_ioio_location_borrow_policy_overrides` — add three nullable
   per-asset overrides for approval, preparation, and return inspection. This
   migration does not rewrite existing equipment settings or bookings.

Before execution, take and validate the normal production database backup, run
the read-only preflight above, and confirm the production migration history has
no failed or unresolved entry. Use the approved deployment environment and the
repository's normal Prisma migration deployment command; do not run migration
SQL by hand or mark migrations applied manually.

After execution:

1. Confirm all three migration names have successful entries and no unresolved
   entries remain.
2. Confirm the featured-order, location-policy, and three override columns
   exist with the expected PostgreSQL types.
3. Rerun the location preflight to compare root/descendant inventory counts
   with the pre-migration report. Confirm each intended root has exactly one
   stored key (`STORAGE_ROOM` or `SOLDERING`) and descendants remain discoverable
   through `Location.parentId`.
4. Compare organization, user, asset, AssetModel, AssetLocation, booking,
   Handbook, and Storage metadata counts to the backup snapshot. These
   migrations do not delete or rewrite those records.
5. Deploy the application after the migrations. Verify Staff Inventory can
   feature/reorder an ordinary product, and verify Breadboard Kit then Grove
   Kit lead the student catalogue. Verify a staff user can independently save
   approval, preparation, and return-inspection overrides on restricted
   equipment; confirm student indicators and booking behavior follow the saved
   approval value. Check with a staff-approved test account.

The changes are nullable/additive, so rollback should be an application
rollback after assessing compatibility. Do not automatically drop columns or
reverse the location backfill; preserve the stored policy identity for review.

## Existing baseline schema drift

The deployed-baseline replay and the current release replay show the same
pre-existing database objects that are not represented in `schema.prisma`:

- Legacy `BookingAsset` foreign keys for `assetKitId`,
  `bookingModelRequestId`, and `sourceKitId`.
- The `ConsumptionLog.bookingAssetId` foreign key.
- `HandbookArticle.categoryId`, its index, and its foreign key.
- Location address/description trigram indexes and some database index names
  that differ from Prisma's generated names.

These differences predate the featured-order and location-policy migrations.
The local database also has an extra, branch-external Handbook revision/taxonomy
migration and four empty Handbook tables. Keep those local objects and rows
intact. This release adds no compatibility repair for baseline drift and must
not rewrite old migration files or drop legacy objects. Track reconciliation
as separate schema maintenance after the release.

## Supabase Auth templates hosted outside the repository

The six Auth flow HTML/text templates are generated locally by
`apps/webapp/scripts/ioio-auth-templates.ts`, then hosted/configured separately
for the production Auth service. Update and verify all six during deployment:

| Auth flow key      | User-facing workflow                |
| ------------------ | ----------------------------------- |
| `CONFIRMATION`     | Registration and email verification |
| `MAGIC_LINK`       | Passwordless sign-in                |
| `RECOVERY`         | Password reset                      |
| `INVITE`           | Supabase Auth invitation            |
| `EMAIL_CHANGE`     | Email address change                |
| `REAUTHENTICATION` | Identity re-verification            |

Generate the templates from the release checkout, publish the generated files
to the existing approved static origin, and update the corresponding
`GOTRUE_MAILER_TEMPLATES_<FLOW>` URLs and subjects (or the matching hosted Auth
template settings). Set the Auth sender name to IOIO Lab using the existing
approved mail configuration. Verify links, redirect destinations, token
placeholders, and sender delivery with synthetic accounts in an isolated
environment. Application-generated workspace emails are managed separately in
the app and do not update these Auth-hosted templates.

## Development-only material

Local fixture rows and synthetic test accounts are in the local database, not
in a release seed. The local PostgreSQL dump is outside the repository. Root
`.env` files, Supabase local `.env`, database dumps, build output, and caches are
ignored. `.env.example` is a placeholder template and contains no live local or
production credentials. Do not add local credentials, fixtures, dump files, or
development URLs to the release.
