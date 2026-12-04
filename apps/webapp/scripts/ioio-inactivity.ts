import { db } from "../app/database/db.server";
import { runInactivity } from "../app/modules/ioio-lifecycle/service.server";

const mode = process.argv[2];
const organizationId = process.env.IOIO_INACTIVITY_ORGANIZATION_ID;

async function main() {
  if (!organizationId || (mode !== "--dry-run" && mode !== "--apply")) {
    throw new Error(
      "Set IOIO_INACTIVITY_ORGANIZATION_ID and choose --dry-run or --apply."
    );
  }
  process.stdout.write(
    JSON.stringify(
      await runInactivity(organizationId, mode === "--apply"),
      null,
      2
    ) + "\n"
  );
}

void main()
  .catch(() => {
    process.stderr.write(
      "IOIO inactivity check failed. Review the configured workspace, activation settings, and database access. Pending Auth cleanup can be retried.\n"
    );
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
