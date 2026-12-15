# IOIO Lab — Technical handoff and operations guide

**Status snapshot:** 15 December 2026  
**Repository:** [I-O-I-O/shelf.nu](https://github.com/I-O-I-O/shelf.nu)  
**Live pilot:** [ioiolab.netlify.app](https://ioiolab.netlify.app)  
**Audience:** incoming maintainers, technical teaching assistants, lab administrators and contributors

> This is the handoff for the existing IOIO pilot, not a proposal to rebuild it. It describes the deployment and development work reported during the internship, the repository state checked on 15 December, and the next actions needed to make maintenance reproducible. It is not a live audit of the host or a statement that every feature has passed a production acceptance test.

## 1. Purpose and design principles

IOIO Lab is a university laboratory equipment-management service built on the open-source Shelf.nu platform. The aim is to make the lab easier to discover, understand and use, while giving teaching assistants (TAs) and staff an accurate picture of equipment, availability, custody, storage, maintenance and borrowing requests. Students should be able to find equipment, understand borrowing conditions, request or collect it, and return it through a clear workflow. Staff should be able to manage the same lifecycle without losing historical records.

The project is a fork, not a separate greenfield implementation. Retain the upstream architecture, data model, established permissions and operational rules wherever possible. IOIO-specific behavior should extend existing routes and services. Avoid maintaining parallel copies of working features. Make improvements small, reviewable and reversible.

The pilot is designed around low recurring costs, using existing university resources, open-source infrastructure and a public Netlify subdomain. A zero-cost deployment is an objective, not a guarantee: hosting and relay limits, AI allowances, email limits, physical hardware and backup capacity all need ongoing review. Do not introduce paid services without authorization.

A companion document, `IOIO_EXPERIENCE_ROADMAP.md`, covers the non-technical lab experience and proposed improvements.

## 2. Current state at handoff

The following distinction is critical: merged Git history, the actual running image, and locally patched helper code are not currently identical.

| Area | State on 15 December 2026 |
| --- | --- |
| Production base | `b642268dcbe57c83e81823cff75bc351af18130e` (PR #12) |
| Production app | Same base plus a locally built Organize multi-parent hotfix; cutover succeeded on 15 December. |
| Production helper | New OAuth credential configured securely; planner instructions and diagnostics were prepared as a separate helper patch. Inspect installed source to establish exact differences. |
| Organize client timeout | Increased from 20 to 110 seconds; applied successfully and preserved during the Organize deployment. |
| Organize browser workflow | Multi-parent container creation reported working after the hotfix. |
| PDF import | A small PDF previously succeeded after reauthentication. The subsequent B442 inventory batch failed validation; a corrective script was delivered, but successful execution/deployment and browser import are **not confirmed** at this handoff. |
| Upcoming release | [PR #13](https://github.com/I-O-I-O/shelf.nu/pull/13), `feat/ioio-lab-release`, open and unmerged. |
| PR #13 checked head | `3304319b7a8677f62bd4ddb448dc9f00fe4454e6`. Test, React Doctor and Docs build workflows all completed successfully for this commit when checked on 15 December. |
| PR #13 browser acceptance | Separate staff/student account approval, collection and return workflow still needs a complete authenticated browser test; do not treat green CI as a substitute. |
| Backups | Nightly combined backup installed; isolated database/storage restore drill passed on 9 December. Real reboot, full app recovery, and independent off-device recovery not established. |
| Email | Production app and Supabase Auth use the dedicated Gmail notification account via authenticated SMTP. A university mailbox received a verification message in spam. |
| Inventory images | Free public-source discovery is available; coverage remains incomplete. AI-assisted image search was not enabled. |

### 2.1 Immediate handoff priorities

1. Record the current production image ID and hotfix label; compare actual app and helper sources against Git. Do not rebuild from an older base and unknowingly discard working changes.
2. Confirm whether the inventory PDF fix has been installed. If not, review its source, run its tests, and deploy it using the guarded procedure described below. Verify one actual B442 PDF, then a second batch containing different locations.
3. Reconcile all production-only patches and configuration requirements with PR #13 (or a small separately reviewed prerequisite PR). Commit maintainable tests and deployment instructions; never commit secrets, private backups, raw inventory journals or credentials.
4. Review PR #13's latest head and CI again, complete the local acceptance checklist, and obtain explicit approval before merging or deploying its migrations.
5. Confirm the nightly backup still succeeds, measure actual free space after recent builds, and close the credential-recovery and off-device backup gaps.

### 2.2 Relevant release history

| PR | Summary |
| --- | --- |
| [#7](https://github.com/I-O-I-O/shelf.nu/pull/7) | Annual student borrowing access approval, staff administration, student/staff boundaries. |
| [#8](https://github.com/I-O-I-O/shelf.nu/pull/8) | Communications lifecycle, consistent branding and email presentation, reply-to safeguards, inactivity tracking, auth layout improvements. Additive migration applied in production. |
| [#9](https://github.com/I-O-I-O/shelf.nu/pull/9) | Privacy link, inactivity policy (warning at 23 months, 24-month inactivity threshold), password UI improvements. Automatic removal was not enabled in the pilot; verify the live settings. |
| [#10](https://github.com/I-O-I-O/shelf.nu/pull/10) | Consolidated Settings, student profile/security/email preferences, out-of-stock behavior, email verification UX. |
| [#11](https://github.com/I-O-I-O/shelf.nu/pull/11) | Durable bulk image discovery, removed image controls from PDF review, safe undo-import functionality. |
| [#12](https://github.com/I-O-I-O/shelf.nu/pull/12) | Responsive inventory toolbar adjustments. Current production Git base. |
| [#13](https://github.com/I-O-I-O/shelf.nu/pull/13) | Open release: branding, inventory/catalogue, approval and return workflow, location borrowing-policy overrides, Handbook and QR tracking improvements. Four new migrations. |

## 3. Architecture

```mermaid
flowchart LR
    Student[Students and staff] -->|HTTPS| Edge[Netlify public origin]
    Edge -->|Restricted reverse proxy| Funnel[Tailscale Funnel]
    Funnel --> App[Docker web application]
    App -->|Prisma| DB[PostgreSQL 17]
    App --> Gateway[Private Supabase API gateway]
    Gateway --> Auth[Supabase Auth]
    Gateway --> Storage[Supabase Storage]
    Storage --> Disk[Persistent file storage]
    App -->|SMTP| Mail[Dedicated Gmail notifications]
    Auth -->|SMTP| Mail
    Auth --> Templates[Private email template origin]
    App -->|Loopback relay| Socket[Private Unix socket]
    Socket --> Helper[Unprivileged import helper]
    Helper -->|Claude Code structured output| AI[Claude account]
    App -->|Bounded public sources| Images[Image discovery]
    DB --> Backup[Combined backup]
    Disk --> Backup
```

### 3.1 Technologies and responsibilities

| Component | Responsibility |
| --- | --- |
| Shelf.nu fork | Assets, asset models, inventory, custody, QR codes, kits, bookings, organization membership and authorization. |
| React / React Router 7 / TypeScript | Student and staff web interfaces, loaders and actions, server-rendered routes. |
| Hono / Node.js | Application HTTP runtime and server integration. |
| Prisma / PostgreSQL 17 | Durable relational data and migration history. |
| Self-hosted Supabase | User authentication and uploaded file/object storage. Auth runs GoTrue; an internal API gateway fronts the required endpoints. |
| Docker / Compose / Buildx | Reproducible service configuration, app images and local Linux builds. |
| Netlify | Public HTTPS website and reverse proxy; no custom domain is required for the current pilot. |
| Tailscale Funnel | Connects the public edge to the Linux host without exposing all host services. |
| systemd | Import helper, private proxy socket, nightly backups and ordered boot recovery. |
| Gmail SMTP | Verification, password recovery and authorized lab notification delivery. |
| Claude Code CLI | Optional semantic inventory/PDF analysis and natural-language Organize proposals. |
| PDF.js / local PDF extraction / OCR | Extracts document text; OCR is a fallback, not an inventory-authority mechanism. |
| GitHub Actions | Lint, typechecking, tests, builds, React Doctor and documentation checks. |
| pnpm / Turborepo | Workspace dependency management and builds. |

### 3.2 Public and private boundaries

The browser-facing origin is `https://ioiolab.netlify.app`. `SUPABASE_URL` must be suitable for the browser, while `SUPABASE_INTERNAL_URL` is the server-only private gateway (the production container gateway is named `ioio-pilot-api-gw`). Use the established URL-mapping utilities for signed/public storage URLs; preserve signatures and query strings.

- Only the required application and restricted Auth/Storage routes belong behind the public proxy. Never expose PostgreSQL, Studio, privileged Auth administration, PostgREST administration, the helper, Docker or the private socket.
- The React Router action-origin exception is for the exact public hostname. Keep origin validation and CSRF protections intact. Do not use wildcard origins or trust arbitrary forwarded headers.
- `SUPABASE_ANON_PUBLIC` is intended for browser use subject to authorization policies. `SUPABASE_SERVICE_ROLE`, database credentials, SMTP app passwords, session secrets, helper bearer tokens and Claude credentials are server-only. Never print the full environment or Docker inspection output to a shared terminal transcript.
- Every server action must verify role, organization membership, entity ownership and permissions independently of UI controls. Do not use a hidden button as an access control.
- Treat imported text, web content and AI output as untrusted. AI may suggest; only the authorized application may validate and perform writes after human review.

## 4. Repository layout and development

| Path | Maintainer guidance |
| --- | --- |
| `apps/webapp/app/routes/` | React Router loaders/actions and UI route composition; keep server authorization in actions. |
| `apps/webapp/app/modules/` | Domain services for inventory, borrowing, locations, users, communication, IOIO features and imports. |
| `apps/webapp/app/modules/ioio-staff/` | Staff import, image discovery, Organize and location workflows; most December hotfix logic lives here. |
| `apps/webapp/app/modules/ioio-student/` | Student-facing access and borrowing workflows. |
| `apps/webapp/app/components/` | Shared components, responsive UI, design system. |
| `apps/webapp/app/utils/` | Authentication, security, URL mapping, permissions and common utilities. |
| `apps/webapp/test/` | Route tests and shared test helpers; do not put route tests in the live route tree. |
| `apps/webapp/scripts/ioio-import-helper.server.ts` | Standalone helper entry point; helper release must agree with the app contract. |
| `apps/webapp/scripts/ioio-auth-templates.ts` | Auth email templates for the upcoming release. |
| `apps/webapp/Dockerfile.image` | Production app image build. |
| `packages/database/prisma/` | Sole owner of Prisma schema and migrations. |
| `packages/permissions/` | Shared permissions and role logic. |
| `packages/datetime/`, `packages/labels/`, `packages/quantity-control/` | Shared workspace libraries. |
| `apps/companion/` | React Native/Expo companion app; no server secrets in public mobile configuration. |
| `apps/docs/` | Project documentation, including the release preflight guide on PR #13. |
| `.github/workflows/` | CI and repository checks. |

### 4.1 Getting started locally

Obtain repository access from the project maintainer and clone the fork. Use a separate development database; never configure local Vite with production database or service-role credentials. Read the repo's current `package.json`, lockfile and `.env.example` before setup. The earlier project guide specifies Node.js 22.20+ and pnpm 9.15+; follow the checked-out version's requirements. The production Dockerfile uses Node 22 and its own pinned pnpm version. Use the repo's package manager, not a new unrelated global version.

```sh
git clone https://github.com/I-O-I-O/shelf.nu.git
cd shelf.nu
git status --short --branch
node --version
pnpm --version
pnpm install --frozen-lockfile
# Configure .env from .env.example with LOCAL values, outside Git.
# Start the separate local Supabase stack before using database-dependent commands.
pnpm db:generate
pnpm webapp:dev
```

The internship development environment used Docker Desktop on macOS, with a separate Supabase CLI project and loopback ports (API 58321, DB 58322, Studio 58323, email inbox 58324). These are local settings, not requirements for all developers. Port 3001 was used when the usual web port 3000 was occupied. Match `SERVER_URL` to the actual local origin, and use the local Supabase email inbox for test verification. The local fixture dataset is not production data. Obtain or generate synthetic staff/student accounts in the local environment; never copy real passwords or reset production users for testing.

If the existing separate local Supabase project is available, the development procedure was:

```sh
# In the LOCAL Supabase infrastructure directory:
supabase start
# In the repository workspace:
pnpm db:generate
pnpm --filter @shelf/webapp exec dotenv -e ../../.env -o -- vite --host 127.0.0.1 --port 3001 --strictPort
```

This explicit command assumes the repository root `.env` and the existing dependencies. Verify paths and ports on the new machine. After schema changes regenerate Prisma and restart Vite rather than attempting SQL repair for stale generated-client errors.

### 4.2 Validation before opening or updating a PR

```sh
pnpm webapp:test:changed
pnpm webapp:validate
pnpm webapp:build
pnpm turbo lint
pnpm turbo typecheck
# For a specific Vitest invocation, use --run, not watch mode.
# For a deliberate full validation: pnpm webapp:validate:full
```

Use affected tests during development, then CI and a targeted browser smoke test. Keep app and helper schema changes in sync. Tests must cover successful behavior and rejected unauthorized/ambiguous inputs. Avoid embedding production inventory lists, identities or credentials in test fixtures; replace real data with equivalent synthetic cases.

### 4.3 Working agreement

- Branch from the intended base. Check `git status`, HEAD, remote and existing PR before making changes.
- Do not merge unrelated experiments, rewrite upstream history, edit old migrations, or commit build outputs and secrets.
- Document operator prerequisites and required migrations in the PR body. Include rollback, reproduction and acceptance steps.
- Keep hotfixes tracked in Git. For the December server-only patches, compare the actual modified files against the target branch and port behavior/tests rather than blindly copying the entire older directory.
- Green CI does not authorize deployment. A designated maintainer approves releases.

## 5. Production operations

### 5.1 Access and layout

The production pilot runs on a Linux host managed through an authorized SSH/Tailscale account. Obtain the actual host, user, access permissions and emergency contact privately from the lab maintainer. Do not publish private network addresses, Funnel identity, personal account names or recovery credentials.

The operator's home directory contains the production Compose project (`ioio-supabase-pilot`), a Git checkout used for image builds, and timestamped release/hotfix workspaces. Paths below use `$HOME` to avoid hardcoding the operator identity. They are valid only when logged in as the designated Linux operator, not on a developer's Mac.

| Service/container | Role |
| --- | --- |
| `ioio-pilot-app` | Live web app; host loopback port 3002 to container port 8080. |
| `ioio-pilot-tailscale` | Funnel; shares app network namespace. |
| `ioio-pilot-import-relay` | Private helper relay; shares app network namespace. |
| `ioio-pilot-db` | PostgreSQL, database `postgres`. |
| `ioio-pilot-auth` | GoTrue authentication. |
| `ioio-pilot-storage` | Supabase object files, with persistent host storage. |
| `ioio-pilot-imgproxy` | Image transformations. |
| `ioio-pilot-api-gw` | Private API gateway; internal port 8000. |
| `ioio-pilot-email-templates` | Static HTML Auth template origin. |
| `ioio-import-helper.service` | Host systemd service (unprivileged), loopback port 8787. |
| `ioio-import-helper-proxy.socket` / `.service` | Private socket bridge to the helper. |
| `ioio-combined-backup.timer` / `.service` | Nightly verified combined backups. |
| `ioio-production-start.service` | Ordered recovery/startup. |

The app, relay and Funnel must be treated as a coordinated set during a container replacement because the relay and Funnel share the app's network namespace. Recreating only the app can leave a stale connection to the previous namespace. Preserve Tailscale state and the relay socket mount, and verify public login after cutover. The older storage proxy components, if still present, also require inventory before any network changes. Do not remove them just because names look redundant.

### 5.2 Safe routine checks

Run these on the authorized host. These report status or narrowly selected non-secret fields. Logs should still be treated as private operational material.

```sh
date
df -h "$HOME" /var/backups
docker ps --format 'table {{.Names}}\t{{.Status}}'
docker image inspect "$(docker inspect -f '{{.Image}}' ioio-pilot-app)" \
  --format 'image={{.Id}} revision={{index .Config.Labels "org.opencontainers.image.revision"}} hotfix={{index .Config.Labels "ioio.hotfix"}}'
systemctl is-active ioio-import-helper.service ioio-production-start.service
systemctl list-timers ioio-combined-backup.timer --all --no-pager
curl -fsS --max-time 10 -o /dev/null -w 'Local login: %{http_code}\n' http://127.0.0.1:3002/login
curl -LfsS --max-time 20 -o /dev/null -w 'Public login: %{http_code}\n' https://ioiolab.netlify.app/login
```

Use the actual known login route if it changes. HTTP 200 confirms reachability only, not a successful login, borrowing transaction or Claude inference. Do not run full `docker inspect`, `systemctl show` environment dumps or `cat .env` in a transcript.

### 5.3 Deployment procedure and rollback discipline

1. Agree on a maintenance window and exact approved release. Confirm nobody is importing, modifying inventory or collecting equipment during cutover. Check available disk space and builder capacity; recent builds create large layers and rollback images. Do not use broad `docker system prune` or delete volumes.
2. Verify a recent combined backup and create a fresh pre-release recovery point when appropriate. Keep the old image/container configuration and the helper's private rollback copy. Review whether database migrations are required.
3. Fetch the approved Git revision, archive it into a fresh release directory, apply only reviewed tracked patches, and build there. Never include a production `.env`, backup, real inventory PDFs or credentials in the Docker build context.
4. Run tests and verify the exact new image ID before cutover. The historically used Buildx builder is `ioio-access-builder` (Linux amd64). Example build from a clean approved release directory:

   ```sh
   # REV must be the approved exact commit; use a distinct tag for patched builds.
   docker buildx build --builder ioio-access-builder --platform linux/amd64 \
     --load --progress=plain \
     --label "org.opencontainers.image.revision=$REV" \
     -f apps/webapp/Dockerfile.image -t "ioio-lab:$REV" .
   ```

5. If migrations are needed, follow the reviewed release guide in section 6. The current image entry point runs the app; do not assume it applies migrations automatically.
6. Use the reviewed guarded deployment script to clone the existing runtime configuration, preserve mounts and environment privately, prepare the replacement, switch the app/relay/Funnel together, and verify local login, authenticated relay connectivity, Funnel and Netlify. Never reconstruct the runtime environment from a stale chat snippet.
7. Complete the staff/student browser checks and actual PDF/Organize smoke test. Record timestamp, base revision, hotfix label, image ID, backup path, rollback suffix, migrations, helper revision and test outcome in a private deployment ledger.
8. If cutover fails, stop and follow the saved rollback configuration to restore the previous app, matching relay and tunnel. If helper source was changed, restore its corresponding source and service configuration too. App rollback does not reverse database migrations; check schema compatibility before rolling back a migrated release. Never restore a database dump over production as a routine app rollback.

The latest confirmed app rollback suffix is `-pre-organize-parents-20261215T153033Z`, and the corresponding private backup is under `ioio-production-backups/pre-organize-parents-20261215T153033Z` in the operator home. Check whether a subsequent successful deployment superseded it. The source workspace for that hotfix is `ioio-organize-parents-20261215T145937Z`. These are recovery references, not instructions to start the old containers unconditionally.

### 5.4 Existing operational scripts

These were delivered to or created by the operator during the internship; they are not all committed to the repository. Check availability and checksum/source before reuse. A script intended for a specific historical image must not be rerun against an unrelated current release.

| Script | Purpose |
| --- | --- |
| `ioio-deploy-communications.py`, `ioio-deploy-auth-polish.py`, `ioio-deploy-settings.py` | Historical release procedures, useful as references rather than generic installers. |
| `ioio-switch-gmail.py` | SMTP cutover with private configuration. |
| `ioio-connect-claude.py` | Helper relay integration; credential mechanism subsequently updated. |
| `ioio-reliability-install.sh` | Installed combined backup and ordered boot service; includes isolated restore-test mode. |
| `ioio-deploy-images.py`, `ioio-deploy-toolbar.py` | Guarded production app rollout patterns. |
| `ioio-organize-timeout.py` | Applied non-document helper timeout increase. |
| `ioio-fix-organize-parents.py` | Applied Organize multi-parent code patch and build/cutover. |
| `ioio-fix-inventory-pdf.py` | Pending/unconfirmed PDF parser and helper compatibility fix; built-in regression fixtures, guarded rollout and rollback. |

The handoff task is to turn these ad hoc operations into reviewed repository tooling and a versioned runbook. Do not publish script bundles containing actual stock records or private configuration. The PDF hotfix script embeds the real import batches for its regression run; extract the patch and substitute synthetic regression fixtures before committing.

## 6. Upcoming release (PR #13)

PR #13 is not deployed merely because it is open or CI is green. At the checked head it includes:

- Consistent IOIO red (`#E4032E`), logo and email branding.
- Broken-equipment and return-with-issues handling, inspection and Return to service actions.
- Student catalogue ordering (featured products, responsive grid/list and four-column maximum), clearer quantity titles, compact approval labels and staff ordering controls.
- Staff Handbook category deletion controls, borrowing approval/preparation/return-inspection policy defaults and independent overrides.
- Borrow submission, approval queue visibility, cancellation, My Loans lifecycle states, and post-approval collection/preparation/QR assignment; ordinary items should not be treated as kits.
- Consolidated Lab Status/Needs attention and guarded conversion between quantity and individual QR tracking, retaining historical identity/records.

### 6.1 Database migrations

Review `apps/docs/ioio-release-preflight.md` on the release branch before applying these four migrations in order:

1. `20261214120000_ioio_asset_model_featured_order` — nullable featured ordering field on AssetModel.
2. `20261214170000_ioio_location_borrow_approval_policy` — nullable location policy identity and initial backfill.
3. `20261214180000_ioio_soldering_location_policy_backfill` — room-name/code recognition backfill.
4. `20261214200000_ioio_location_borrow_policy_overrides` — three nullable per-asset overrides.

The local database records these applied. The production database has not been reported migrated to this release. They are additive and do not rewrite inventory quantities, bookings, users or images. Still take a fresh backup, inspect Prisma migration history, run the documented read-only location-root/descendant and legacy-override preflight, and compare before/after counts. Resolve zero or multiple matching roots before migration. Use the approved Prisma migration deployment workflow against the exact target; never manually mark migrations as applied to suppress errors. There is known historical schema drift (including Handbook and other existing constraints/indexes); do not drop those objects as part of this release.

The policy decision is important: restricted Storage Room and Soldering locations default to staff approval, preparation and return inspection. Staff can independently override each default. Legacy false/off settings may be treated as inherited; review the production affected set before rollout because intentional historical off values cannot always be distinguished from defaults.

### 6.2 Auth templates and communication

Publish and configure the six templates generated by `apps/webapp/scripts/ioio-auth-templates.ts`: CONFIRMATION, MAGIC_LINK, RECOVERY, INVITE, EMAIL_CHANGE and REAUTHENTICATION. Keep the static template origin private, configure valid GoTrue URLs/subjects and sender name IOIO Lab, and verify actual links with synthetic accounts in an isolated environment. Do not accidentally replace the Gmail SMTP overlay when recreating Auth.

### 6.3 Mandatory release acceptance checklist

- [ ] All live-only Organize, helper authentication and PDF parser changes reconciled with the release branch; test the shared contract in both runtimes.
- [ ] Latest PR CI green; migration plan and backup verified; no unexpected destructive changes.
- [ ] Separate verified student and staff accounts: ordinary in-stock borrowing, restricted ordinary item requiring approval, quantity items, QR-tracked items and actual kits.
- [ ] Confirm submission persists a request, removes submitted basket lines once, displays Pending approval in My Loans and appears in staff Lab Status; reload confirms state. No false success or duplicate bookings.
- [ ] Staff approve/decline/cancel; preparation and collection occur in the right order. Test explicit overrides and no accidental kit choices for ordinary items.
- [ ] Return and issue/inspection workflows; broken equipment cannot be borrowed until authorized Return to service. Historical custody/QR/booking records remain accessible.
- [ ] Out-of-stock state, access approval, role restrictions, settings, password/email change, verification/resend and reply-to.
- [ ] Catalogue grid/list, featured ordering, mobile screen sizes, Handbook deletion protections and official red branding.
- [ ] Organize multiple parent shelves, duplicate/ambiguous parent rejection; PDF import exact room/quantity, review/undo; uploaded asset image and thumbnail access.
- [ ] Public and local routes work; fresh backup and rollback notes recorded; designated approver accepts the release.

PR #13's description reports a focused suite passing and notes previous local full-suite failures, including unrelated timeout/Handbook cases and a corrected loans fixture. Latest GitHub workflows were successful when checked. Complete the browser workflow regardless. Do not publish a claim that the full end-to-end process is validated before it is.

## 7. Accounts, privacy and lab policies

The roles are conceptually Owner/admin, Staff (including authorized TAs) and Student. Use the existing role and permission system rather than treating university email domain or UI visibility as proof of staff status.

- Students register and verify email; the lab's annual borrowing approval cycle is renewed in August. Students can browse while restricted borrowing requires appropriate approval. Staff process student approvals; owner/admin controls staff privileges. Revoking access should preserve history.
- The 24-month inactivity lifecycle is distinct from annual borrowing approval; the policy was adjusted to warn at 23 months, but automated removal is not verified/enabled in the pilot. Establish institutional retention and deletion authority before enabling it.
- Only approved communications should be sent to monitored reply-to addresses. Do not expose private student emails to other students; avoid using real accounts for development tests.
- Keep student profiles, booking/custody history, TA records, inventory reports and original images/journals private. Review university policy and applicable privacy obligations with the responsible institutional owner. Do not infer legal compliance from implementation alone.

## 8. Email service

Production switched to the dedicated notification Gmail account on 7 December. Both app mail and GoTrue use `smtp.gmail.com:587` with STARTTLS. The account is institutionally administered; request access through the owner. Never commit or share the SMTP app password. The former Compose overlay named `docker-compose.mailjet.yml` is a historical filename, not evidence that Mailjet is active.

Current Auth Compose reconstruction must include the final private Gmail overlay. In the production Compose directory, the overlay set is:

- `docker-compose.yml`
- `docker-compose.pilot.yml`
- `docker-compose.mailjet.yml` (historical filename)
- `docker-compose.gmail.private.yml` (private; not for Git)

Use the correct project name and inspect the live configuration through a filtered check before recreating Auth. Do not print the merged Compose configuration, which may contain secrets. Never revert to the old sender setup unintentionally. Delivery to university mailboxes may go to spam/quarantine; a successful test was received in spam. Add clear check-spam/resend guidance, use a monitored reply-to, and test delivery after any template or sender change. Gmail has provider quotas and anti-abuse limits; verify current policy, avoid bulk bursts and do not promise unlimited mail.

## 9. AI helper, Organize and inventory import

### 9.1 How the helper is connected

The host runs an unprivileged `ioio-import-helper.service` (service account `ioio-helper`) from `/opt/ioio-import-helper`. The private listener binds only to 127.0.0.1:8787. A systemd socket proxy and `ioio-pilot-import-relay` bridge that endpoint into the app's namespace. The app uses a private loopback URL and a server-only bearer token; both are configured outside the source repository. The CLI uses structured JSON output, no enabled tools, no session persistence and an explicit subprocess environment allowlist.

The initial copied interactive OAuth session expired. On 15 December a new token was successfully tested, then installed as a root-only credential using systemd `LoadCredential`. The runner reads the credential through the systemd credential directory and forwards `CLAUDE_CODE_OAUTH_TOKEN` to the CLI. This is a private runtime patch, not yet established as a tracked release feature. Do not copy tokens into source, fixture files, shell history, browser payloads or shared diagnostic output. A health request and even an authenticated relay test only prove connectivity; actual inference must be verified with a small approved request.

The university account arrangement must be explicitly authorized for the shared service, including provider terms and privacy/data handling. Verify whether usage falls within the subscription, whether paid overage/credits can be consumed, and who controls spending. CLI list-price estimates are not proof of actual additional billing. Do not assume OAuth tokens never expire, that an account subscription automatically authorizes unattended multi-user integration, or that API credits are available. Evaluate a supported application-authentication alternative with the institutional account administrator if needed.

### 9.2 Timeouts and useful diagnostics

The Organize client deadline was raised to 110 seconds (`IOIO_IMPORT_HELPER_TIMEOUT_MS=110000`), while the helper's ordinary processing deadline is 90 seconds. PDF analysis uses a longer app deadline (240 seconds configured) and helper processing deadline (210 seconds configured). The helper allows up to two concurrent requests. Verify actual live non-secret settings after recreating containers. Edge/proxy deadlines may differ; do not solve an unrelated validation failure by repeatedly increasing timeouts.

```sh
sudo journalctl -u ioio-import-helper.service --since '30 minutes ago' --no-pager -o cat \
  | grep -E 'import_helper_(analysis_started|request_finished|inference_failed|timeout|completed|plan_validation)' \
  | tail -n 40
docker logs --since 30m ioio-pilot-app 2>&1 \
  | grep -E 'ioio_import_helper_client_result|ioio_inventory_document_analysis|ioio_inventory_chunk_failed|ioio_inventory_table_review_fallback' \
  | tail -n 30
```

| Signal | Interpretation / next action |
| --- | --- |
| `process_exit` | CLI subprocess exited; check installed runtime and authentication with an authorized minimal test, not a token dump. |
| `aborted` at ~20 seconds | Historical client deadline; check live timeout and proxy behavior before changing anything. |
| `invalid_helper_proposal` | CLI returned output rejected by schema or semantic validation. Inspect safe rule/field diagnostics, retain validation. |
| `invalid_request` with 2 bytes | May be the intentional `{}` negative request used by deployment/relay checks; not automatically an inference failure. |
| `success` / HTTP 200 | Helper completed; a later app-level resolver/review error may remain. |
| `lineItemCount: 0` with extracted text | Readable document not recognized as a structured inventory table. Check actual extraction and parser, not OAuth. |

Do not log raw prompts, raw model output, personal documents or actual tokens. If adding diagnostics, use known error codes and allowlisted structural field names, without content or secrets.

### 9.3 Organize workflow and the multi-parent hotfix

Organize translates a natural-language request to a strictly typed plan, resolves real locations inside the authorized organization, shows a preview, and requires staff confirmation. AI has no direct database/write access. `shelf-task-plan.server.ts`, `import-helper-contract.server.ts`, `import-helper-service.server.ts`, `location-structure.server.ts` and `staff.organize.tsx` are the relevant code.

There were two separate failures on 15 December: short client timeout, followed by invalid planner responses. Later, valid multi-shelf creation plans hit a single-existing-parent restriction in the app proposal builder. The app's create service already accepted per-node parents. The deployed fix retains each resolved existing parent and displays the proper parent path for review. A staff browser test of container creation succeeded. Preserve scope checks, order/dependency validation, duplicate handling, and safe application of the reviewed plan; do not bypass by inserting locations through arbitrary SQL.

The operator should use precise room/section context in prompts, preview all proposed parents, reuse existing locations and never overwrite unrelated rooms. It is reasonable for an actually ambiguous/missing location to block the operation; the old error for correctly resolved multiple parents was a bug.

### 9.4 Inventory import and the pending fix

Staff Import prepares a reviewed proposal; uploading a PDF must not mutate inventory. Existing product/asset-model identities, quantities, tracking, category, location and condition must be checked before approval. Duplicate/retry protection and Undo import are important: undo reverses safe recorded changes and refuses conflicting later changes or dependencies. Older imports without sufficient evidence cannot necessarily be undone.

The source journals for Storage Room B442 were converted to a private archive of 17 searchable PDFs and 306 inventory item rows. The archive has a review note with uncertain counts, broken/incomplete stock, deduplicated observations and other assumptions. These are row counts, not confirmed unique model counts or inventory already in production. Do not commit the real archive to a public repo. Expected location hierarchy was planned as Section A (39 shelves, 44 containers), Section B (40 shelves, 20 containers), and main lab B477 Section A (5 shelves, 38 containers). Verify actual location tree and physical labels; do not assume all proposals were applied. Room context is essential because the same shelf codes can occur in two rooms.

A later B442 PDF attempt extracted 1,280 characters, recognized zero structured rows and returned `invalid_helper_proposal` after about 19 seconds. Earlier authentication and Organize were working. Inspection showed the old deterministic parser recognized bin codes but not ordinary shelf codes or the full scoped paths in the generated documents. The pending `ioio-fix-inventory-pdf.py` addresses this in the application and helper together: scoped shelf/container codes, row-level evidence matching, extraction fallback, preserved quantities, safe reviewed fallback when AI enrichment fails, and diagnostics. It preserves the Organize hotfix and uses the prior production image as a guarded starting point. Its tests are designed to parse all 306 rows before building. The script was delivered, but this handoff has no success transcript for its deployment or a completed live import. Verify that before claiming it is fixed.

Use the existing inventory review flow; do not add a competing importer just to work around this error. In the long term, deterministic parsing should own room, product row, quantity and evidence; AI should enrich only uncertain descriptions/categories/identity. Unknown quantities stay unknown. A partially recognized structured document must not silently lose rows. Confirm the exact full location path, including the room, before approving stock. Keep broken/missing components flagged for staff review and never assume imported equipment is ready to borrow.

Example of a synthetic inventory input (not a real stock record):

```text
Organization: IOIO Lab
Room: B442
Location | Item | Quantity | Description
B442 / Section A / A1 | Example test device | 3 | Synthetic regression item
B442 / Section A / A9-1 | Example test cable | 5 | Synthetic regression item
```

After the fix is verified, test one shelf batch and one container batch. Compare original row count, product names, quantities and exact room/parent placement. Then import remaining numbered batches individually, record what was applied and use Undo only after reviewing eligibility. Never apply the same batch twice because a page appeared slow. The B477 notes still need a separately reviewed import dataset; do not use B442 PDFs to populate B477.

### 9.5 Images

Image discovery uses free public sources and is independent of Claude document/Organize authentication. It is a durable server-side queue: one globally leased job, progressive saving, bounded per-item stages, continued processing on navigation/restart, explicit Stop preserving saved images. Staff review sources and matches; coverage is limited. The earlier sample verified 27 of 131 candidates (~20.6%); 85% coverage was not achieved and production coverage is unknown. Do not claim automatic images for all assets. Claude-assisted image discovery is not enabled. Keep manufacturer/model matches and image usage rights in mind; prefer lab-owned photos where available, and do not bulk copy arbitrary copyrighted images.

## 10. Backup, recovery and disk capacity

### 10.1 Current backup mechanism

On 8 December, an automatic combined backup was installed. `ioio-combined-backup.timer` runs daily at 03:15 host local time with `Persistent=true`. The service is root-only and writes timestamped recovery points under `/var/backups/ioio-lab/auto-*`. The installed script verifies archives and checksums before publishing a successful recovery point; retention is seven daily, four weekly and twelve monthly points, with overlaps deduplicated. It does not prune manual or incomplete backups, and waits for seven distinct daily points before pruning expired automatic ones.

| Component | Current coverage |
| --- | --- |
| Database | Logical `pg_dump` of PostgreSQL schemas/data (`database.dump`) plus global roles (`database-roles.sql`). Includes storage metadata and Auth records in the database. |
| Uploaded files | `storage.tar.gz` of the production Storage bind mount, with file-content/path manifest and before/after verification. This should include stored asset/model images and thumbnails where they reside in that mount; confirm all actual buckets and Handbook attachment paths are covered. |
| Configuration | `configuration.tar.gz`, container/network/image metadata, backup service/timer configuration, helper source archive. Contains sensitive credentials in environment/configuration and role dump. |
| App images | Image metadata, not necessarily actual image layers. Recovery needs the correct image or reproducible source/build. Local-only hotfixes must be tracked separately. |
| Not backed up by design | Claude OAuth credential files/token, live Tailscale identity, Netlify account state, externally linked images and files outside the backed-up tree. The later systemd credential drop-in is not in the original helper archive list; document/reconstruct it securely. |

Current backups are on the same host/disk, root-only, not encrypted. The database and file archive are captured live; storage manifests detect ordinary changes but do not make a transactional DB/filesystem snapshot. A disk loss or theft could lose both production and backups. An application UI database-only backup is not an adequate replacement for the combined backup.

### 10.2 Verification and storage-pressure checks

```sh
systemctl list-timers ioio-combined-backup.timer --all --no-pager
sudo journalctl -u ioio-combined-backup.service -n 25 --no-pager
sudo du -sh /var/backups/ioio-lab "$HOME/ioio-production-backups"
df -h "$HOME" /var/backups
docker system df
```

With authorization and adequate free space, run a fresh verified point using `sudo systemctl start ioio-combined-backup.service`. Verify its result in the private logs. To verify an existing archive, select the exact completed recovery directory and run `sudo` with the appropriate permissions to check its `SHA256SUMS`; do not display the contents. To test restoration, the delivered `ioio-reliability-install.sh --restore-test` creates a disposable network-isolated database and extracts backup storage to a private scratch directory. Check the script and capacity before executing it. Do not run restore against production.

The 9 December isolated test restored 9 storage files and queried 28 inventory records, 3 users and 8 storage objects. Those counts describe that recovery point only, not today's live data. The drill verified file hashes and restored roles/database in isolation. It did not start a fully restored app, test actual image rendering or prove recoverability after physical disk loss. The boot recovery service is installed, but a real reboot was not reported tested.

### 10.3 Improvement plan under a small disk budget

1. Measure actual storage and growth (originals, thumbnails, backup archives, Docker layers, build cache, old workspaces). Establish an alert threshold based on available capacity. Keep enough space for the next backup, safe build and isolated restoration; the prepared PDF fix stops below 12 GiB free, which is only a minimum guard, not a universal capacity recommendation.
2. Inventory all Supabase buckets and mount paths. Compare database object counts to physical storage files; verify originals, thumbnails, Handbook attachments and any additional upload locations through actual restored application reads. Keep original photos and metadata. Thumbnails can be treated as regenerable only after verifying regeneration is reliable.
3. Use a budget-approved independent encrypted destination (university managed storage or an authorized external drive). Keep keys/recovery information separately under institutional control. Until that is available, acknowledge same-disk risk; do not label it disaster recovery.
4. Consider encrypted deduplicated/incremental file backups, e.g. a tested restic or Borg workflow, rather than repeatedly storing identical compressed image archives. Select technology only after a recovery test. Retain logical DB snapshots. Set a capacity-aware retention policy with the owner; never silently shorten retention or delete the only known good recovery point.
5. Separate rebuildable Docker caches/artifacts from data. After successful release acceptance, identify obsolete images by ID and retained rollback dependencies before any targeted cleanup. Never prune volumes, the live mount or the most recent validated backup. Review failed/incomplete archives privately instead of accumulating them forever.
6. Run a periodic isolated restore including a functional app, authentication, representative loan/history, storage original/thumbnail, Handbook attachment and proxy mapping. Disable outbound mail and AI in the isolated restoration; use synthetic users. Record time to restore and missing dependencies. Agree an acceptable recovery-point and recovery-time objective with lab leadership.

Suggested operational target for discussion: a nightly recovery point (up to roughly one day of changes lost between successful backups) and a tested recovery process within a mutually agreed working window. These are proposals, not measured SLAs. For high-impact inventory imports, obtain a pre-import recovery point in addition to the routine schedule.

## 11. Troubleshooting and operational ownership

| Problem | First action |
| --- | --- |
| Public site unavailable, local app healthy | Check Funnel and Netlify routing, public origin and the matching container namespace. Do not expose new ports. |
| Local app unavailable | Inspect container state, recent logs, disk and private gateway/DB health. Escalate rather than resetting database. |
| Email not received | Check spam/quarantine, safe Auth mail status, configured Gmail overlay and quota. Do not disable verification. |
| Organize fails | Use helper/app logs. Differentiate timeout, malformed plan, missing/ambiguous parent and actual auth failure. |
| PDF import fails | Check extracted-text/row counts, validation outcome and known parser version. Do not reapply a partially approved import or invent quantities. |
| Image absent | Inspect product identity, file/thumbnail object and storage path mapping. Check image-discovery job progress; avoid duplicate mass downloads. |
| Borrow request not visible | Reproduce as separate student/staff accounts, confirm persisted request and staff scope, inspect lifecycle transition. Never issue misleading success from UI alone. |
| Disk running low | Pause large builds/imports, measure usage, coordinate targeted cleanup and independent backups. Do not delete volumes or rollback data indiscriminately. |

Establish named institutional owners (kept in an access-controlled directory): product/lab owner, technical maintainer, backup/recovery owner, email account owner, AI account/billing administrator and TA workflow owner. Record who can approve a release, manage accounts and restore data. Ensure at least one authorized successor can access the GitHub organization, Linux/Tailscale, Netlify project, Gmail admin/recovery and approved AI configuration without relying on a departing intern's personal accounts.

### 11.1 Handoff acceptance

A successor should be able to clone and run the local app, identify the exact live release, perform safe health checks, explain the app/relay/Funnel dependencies, locate and verify a recovery point, run a disposable restore, make a small tested PR, and follow a reviewed cutover/rollback procedure. The lab owner should know how to approve staff/students, review imports, review broken items, and request operational help. Complete these exercises before the original operator's access is removed.

### 11.2 What belongs in GitHub and what does not

**Publish in Git:** architecture, local development instructions, test cases with synthetic data, versioned migrations, sanitized runbooks, release notes, public service URL, feature behavior, roadmap and contribution process.

**Keep privately:** all account access/recovery details, actual SSH host addresses, credential values and private environment/Compose overlays, container-inspection archives, database dumps, original inventory journals and generated stock PDFs, student/TA data, exact sensitive equipment maps, operational incident details containing personal information, and provider billing/account screenshots. Review room/path examples and the physical security implications with the lab owner before making any operational document public. The room codes here describe the agreed naming convention, not a published equipment-by-room map.

## 12. References and verification basis

- [Repository](https://github.com/I-O-I-O/shelf.nu), [confirmed production base](https://github.com/I-O-I-O/shelf.nu/tree/b642268dcbe57c83e81823cff75bc351af18130e), [open release PR #13](https://github.com/I-O-I-O/shelf.nu/pull/13), [checked release commit](https://github.com/I-O-I-O/shelf.nu/commit/3304319b7a8677f62bd4ddb448dc9f00fe4454e6).
- Existing `IOIO_AGENT_PROJECT_GUIDE.md`: architectural context, development conventions and security boundaries (older revision references are superseded by this dated handoff).
- The operator-provided deployment transcripts from 15 December, the 9 December restore report, existing deployment/reliability scripts and the prepared inventory PDF fix: operational evidence, not proof of subsequent changes or current host health.
- Repository modules: `import-helper-client.server.ts`, `import-helper-service.server.ts`, `import-helper-contract.server.ts`, `inventory-source.server.ts`, `inventory-document-chunks.server.ts`, `inventory-import.server.ts`, `location-structure.server.ts`, `shelf-task-plan.server.ts`, `staff.organize.tsx` under the locations listed above.
- On PR #13: `apps/docs/ioio-release-preflight.md` and `apps/webapp/scripts/ioio-auth-templates.ts`.

Update this handoff whenever architecture, live release, backup policy, ownership or recovery procedures change. Date verification results and distinguish observed, reported, proposed and pending states. The priority is to leave a system that another maintainer can operate safely without reconstructing the internship from chat history.
