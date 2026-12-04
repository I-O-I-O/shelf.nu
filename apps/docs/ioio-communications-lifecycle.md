# IOIO Lab branding, communications and student retention

## Release checklist

- Apply the Prisma migration `20261204150000_ioio_communications_lifecycle` before the web release. It adds two nullable activity timestamps, two private tables with row level security, and a membership guard for retired accounts. There is no data rewrite or retention operation in the migration.
- Set `SMTP_FROM` to the verified Brevo sender. The delivery layer sets the display name to **IOIO Lab**. Confirm that the sender is authorized for the app and for Auth separately.
- Have an authorized lab operator check that `ioiolab@proton.me` accepts replies and has a staff monitoring rota. Set `IOIO_MONITORED_REPLY_TO=ioiolab@proton.me` only after that check. The Student Email compose page works in preview mode before this is configured. Test over SMTP with a staff recipient in a controlled environment and reply to verify the complete path.
- Leave `IOIO_STAFF_NOTES_ENABLE_REPLIES` unset for one-way automated notes. Set it to `true` only when the monitored mailbox is confirmed and the lab wants students to reply to staff-authored notes.
- Keep `IOIO_INACTIVITY_ENABLED` unset or false. Set `IOIO_INACTIVITY_ORGANIZATION_ID` to the official IOIO Team workspace ID and `IOIO_INACTIVITY_OBSERVED_FROM` to the UTC start date of reliable activity collection. A rollout starts the observation window for old accounts with incomplete data. Never backdate it to accelerate deletion.
- Approve the published registration and retention wording, the initial report, and the isolated integration results before activating the worker.

## Mail paths

| Workflow                                                                        | Renderer and reply behavior                                                                                                                                                      |
| ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workspace borrowing, approval, pickup, returns, reminders and extension updates | Workspace customization and preferences feed the shared renderer. A staff note appears in a separate block.                                                                      |
| Shelf workspace invitation                                                      | Shared renderer with the existing signed expiring invitation URL. A staff-authored note identifies the inviter by display name.                                                  |
| Application password recovery                                                   | Shared renderer with the existing recovery link and code.                                                                                                                        |
| Personal message from the student profile or the Team settings compose page     | Shared renderer with a single recipient and monitored Reply-To. Submission history records status, sender and recipient IDs and time. SMTP acceptance does not confirm delivery. |
| Legacy fixed Shelf templates                                                    | Existing structured markup is preserved where it carries scheduling, billing or asset details. Shared branding tokens and the transport footer apply.                            |
| Supabase Auth                                                                   | The six generated Auth flow templates are configured separately.                                                                                                                 |

Existing retry handling remains on automatic mail. The compose page reserves each submission before contacting SMTP. A duplicate request for the same recipient and content on the same UTC day is rejected. A batch contains at most 20 students. An actor can submit at most 30 emails per hour in the workspace. A timeout or crash after claiming a submission can leave its state uncertain. Check Brevo’s submission log before attempting another send. Message bodies, subject lines, and recipient addresses are omitted from operational SMTP failure metadata.

To render the HTML audit gallery using synthetic fixtures:

```bash
IOIO_EMAIL_PREVIEW_DIR=/tmp/ioio-email-previews \
  pnpm --filter @shelf/webapp exec vitest --run app/emails/email-audit.test.ts
```

Open `/tmp/ioio-email-previews/index.html`. Representative variants are labeled in the gallery. The logo is embedded for offline viewing.

## Configure Supabase Auth mail

Generate HTML Go templates and a text reference from the same layout:

```bash
cd apps/webapp
node --import=tsx scripts/ioio-auth-templates.ts /tmp/ioio-auth-mail https://ioiolab.netlify.app
```

Serve the generated HTML on an existing static origin reachable by Auth. Configure the self-hosted Auth service with `GOTRUE_MAILER_TEMPLATES_<FLOW>` URLs and `GOTRUE_MAILER_SUBJECTS_<FLOW>` subjects for `CONFIRMATION`, `MAGIC_LINK`, `RECOVERY`, `INVITE`, `EMAIL_CHANGE`, and `REAUTHENTICATION`. Set `GOTRUE_SMTP_SENDER_NAME=IOIO Lab`. Review the version-specific GoTrue configuration before changing it. The generated text files are review references. Verify the provider's actual MIME alternatives in isolated delivery. Keep confirmation modes, allowed redirects, token lifetimes, and secure email change settings as currently approved. Test both sides of secure email changes if enabled. Restore previous template URLs if a provider sends its fallback content.

Brevo's transactional **anonymous tracking** setting still collects aggregate events. For mail containing authentication links, ask Brevo to confirm that link rewriting and tracking pixels can be disabled for the transactional SMTP traffic, then inspect received MIME with synthetic accounts. Brevo documents an account-wide per-contact consent mode with unknown contacts untracked when set to No. Treat that control as account-wide and confirm how it applies to the actual Auth traffic before changing it.

- [Supabase self-hosted template configuration](https://supabase.com/docs/guides/self-hosting/custom-email-templates)
- [Supabase Auth template variables and link tracking limitations](https://supabase.com/docs/guides/auth/auth-email-templates)
- [Brevo per-contact tracking consent](https://help.brevo.com/hc/en-us/articles/37113920427922-About-email-tracking-pixels-and-the-CNIL-recommendation-in-Brevo)
- [Brevo anonymized transactional tracking](https://help.brevo.com/hc/en-us/articles/11643306229906-Can-I-anonymize-the-tracking-of-opens-and-clicks-for-my-emails)

## Daily inactivity check

Run the following on an approved Linux application host with the release checkout and a private Node environment file. The database connection must see the Auth schema in the same PostgreSQL database. The dry run needs read access to application, Auth and Storage metadata. Review with a DB operator before granting any write access. Output contains workspace user IDs. Keep reports private and set a retention limit for them.

```bash
cd /path/to/approved-release/apps/webapp
umask 077
node --env-file=/path/to/private-ioio.env --import=tsx \
  scripts/ioio-inactivity.ts --dry-run > /path/to/private-reports/inactivity.json
```

Use the existing host scheduler to run daily. Example crontab entry for the designated application account, with deployment-specific paths:

```cron
20 3 * * * umask 077; cd /path/to/approved-release/apps/webapp && /usr/bin/flock -n /path/to/private-reports/inactivity.lock /usr/bin/node --env-file=/path/to/private-ioio.env --import=tsx scripts/ioio-inactivity.ts --dry-run > /path/to/private-reports/inactivity.latest.json
```

After separate approval, use the same job with `--apply` and turn on `IOIO_INACTIVITY_ENABLED=true`. Application writes and Auth cleanup are limited to the configured workspace. Pause the job by reverting it to `--dry-run` and disabling the flag. Keep the date fixed across releases.

The worker warns once per activity cycle after 23 calendar months. Removal cannot occur before 24 calendar months without authenticated activity and remains at least one full calendar month after a successful SMTP warning submission. An explicit temporary SMTP rejection can be retried on the next run. An ambiguous response or interrupted warning leaves the account protected pending review. Any renewed qualifying activity starts a new cycle. The job rechecks eligibility within a serializable transaction, revokes Auth sessions using their existing database cascade, removes membership, and anonymizes attribution while preserving its historical keys. The Auth Admin API then removes the verified identity. A transient Auth failure leaves durable pending cleanup for the next run. A second cleanup attempt treats a confirmed missing Auth identity as success. Review pending cleanup before declaring removal complete.

The job excludes privileged accounts, other workspaces and ownership, open reservations and borrowing obligations, and cases that require retention review such as a profile image or owned Storage object. Inactivity, annual approval and manual access revocation use separate records.

## Isolated release verification

Use an approved disposable PostgreSQL and Auth project with a capture-only SMTP service. Use synthetic accounts, memberships, and fixtures. Verify the exact deployed Auth version, database extensions, and application grants. Run the migration and a read-only report. Verify older accounts with no activity, unused recent accounts, late warnings, renewed activity, protected roles, another workspace, active reservations, incomplete check-ins and custody. Exercise eventual Auth success after failure, a terminated warning submission, and simultaneous worker invocations. Compare booking, BookingAsset, Asset and custody IDs and counts before and after cleanup. Verify the removed address can register with a new Auth ID and the old session no longer has access. Confirm that an existing completed booking retains its equipment and anonymized owner. Test student and cross-workspace message attempts and confirm they cannot contact any recipient. Check branded light and dark states on supported web and companion builds.
