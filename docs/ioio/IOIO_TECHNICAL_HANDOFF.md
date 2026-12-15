# IOIO Shelf public project guide

IOIO Shelf is an IOIO Lab customization of Shelf.nu, built as a TypeScript,
React, Remix and PostgreSQL application in a pnpm/Turborepo monorepo. Shelf.nu
remains the architectural base; IOIO-specific behavior should follow existing
Shelf routes, services, authorization checks and database conventions.

## Development

Use the Node and pnpm versions declared by the checked-out project. Install
workspace dependencies with `pnpm install`, and use the repository's webapp
scripts for development and focused validation. Keep local development on a
separate non-production database. Database schema and migration files belong
to `packages/database/`.

## Inventory safety

Inventory imports create a proposal for staff review. Analysis can extract and
validate source information, but it does not create or update inventory. Staff
must review the proposed rows, explicitly approve them and apply the import.
Evidence must correspond to the uploaded source, organization scope is enforced
on the server, and duplicate protection remains active through review and
application.

## Release safety

Keep application changes, schema migrations and operational rollout as
reviewable release steps. Validate migrations against the intended environment
and use a verified recovery point before a production schema change. Never
commit environment files, credentials, real inventory documents or database
dumps. Keep infrastructure access details, recovery references and deployment
procedures in access-controlled operations records.

Refer to `AGENTS.md` and the guides in `apps/docs/` for repository conventions.
