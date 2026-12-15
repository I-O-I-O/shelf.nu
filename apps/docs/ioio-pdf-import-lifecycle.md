# IOIO inventory PDF analysis lifecycle

## Workflow

The staff upload action validates and persists the PDF, creates a durable
analysis job and returns an operation ID. A background worker processes the
job, while the staff interface polls short status requests, restores progress
after navigation or reload, and opens the review proposal when analysis is
ready.

Jobs report `QUEUED`, `EXTRACTING`, `ANALYZING`, `READY`, `FAILED` or
`CANCELLED`. The worker serializes inference, uses expiring leases, records
successful chunk checkpoints and retries only recoverable failed chunks within
bounded limits. Duplicate submissions for the same document are guarded.

## Evidence and approval

Evidence is accepted only when it can be verified against the uploaded text.
Whitespace and typographic hyphen variants may be normalized for comparison;
the exact source substring is restored for display. Other mismatches remain
invalid. Deterministic parsing remains authoritative for quantities.

Analysis creates a proposal and pending import records only. Authorized staff
must review, explicitly approve and apply the proposal before canonical
inventory changes occur. Organization isolation and existing duplicate checks
remain enforced throughout the lifecycle.

## Operations

The application continues to use its existing authenticated document helper.
No alternate AI provider is introduced. The PDF job lifecycle uses existing
persistence and requires no Prisma migration. Rollback should redeploy the
previous application revision while preserving job and import records for
review; it must not reset inventory or the database.

Before release, verify slow inference, retry and restart recovery, browser
reload behavior, duplicate submission handling, evidence rejection, staff
authorization and the explicit Apply boundary in a non-production environment.
