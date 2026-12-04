import type { LoaderFunctionArgs } from "react-router";
import { Link, useLoaderData } from "react-router";
import { listInactivity } from "~/modules/ioio-lifecycle/service.server";
import { requireIoioStaffAccess } from "~/modules/ioio-staff/access.server";

export const meta = () => [{ title: "Student account inactivity | IOIO Lab" }];

export async function loader(args: LoaderFunctionArgs) {
  const { organizationId } = await requireIoioStaffAccess(args);
  if (
    process.env.IOIO_INACTIVITY_ORGANIZATION_ID !== organizationId ||
    !process.env.IOIO_INACTIVITY_OBSERVED_FROM
  )
    return { configured: false, results: [], next: undefined };
  const page = await listInactivity(
    organizationId,
    new URL(args.request.url).searchParams.get("after") ?? undefined
  );
  return { configured: true, ...page };
}

export default function Inactivity() {
  const { configured, results, next } = useLoaderData<typeof loader>();
  return (
    <section className="space-y-4">
      <h1 className="text-xl font-semibold">Student account inactivity</h1>
      {!configured && (
        <p>Inactivity reporting has not been configured for this workspace.</p>
      )}
      {configured && (
        <p>
          Warnings become due after 23 calendar months of inactivity. Removal is
          no earlier than 24 calendar months after the activity baseline and one
          full month after a successful warning. Dates are in UTC; exclusions
          and warnings awaiting confirmation prevent automated removal.
        </p>
      )}
      <ul className="space-y-3">
        {results.map((item) => (
          <li key={item.userId}>
            <Link
              className="text-primary-700 underline"
              to={`../users/${item.userId}`}
            >
              Student profile
            </Link>
            {" · "}
            {item.reasons.length
              ? item.reasons.join("; ")
              : `Warning ${new Date(item.warnAt)
                  .toISOString()
                  .slice(0, 10)} · Earliest removal ${new Date(item.removeAt)
                  .toISOString()
                  .slice(0, 10)} · ${item.warning}`}
          </li>
        ))}
      </ul>
      {next && (
        <Link
          className="text-primary-700 underline"
          to={`?after=${encodeURIComponent(next)}`}
        >
          Next page
        </Link>
      )}
    </section>
  );
}
