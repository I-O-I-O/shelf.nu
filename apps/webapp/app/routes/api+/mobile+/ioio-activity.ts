import type { ActionFunctionArgs } from "react-router";
import { data } from "react-router";
import { requireMobileAuth } from "~/modules/api/mobile-auth.server";
import { recordIoioActivity } from "~/modules/ioio-lifecycle/activity.server";
import { makeShelfError } from "~/utils/error";
import { error, payload } from "~/utils/http.server";

export async function action({ request }: ActionFunctionArgs) {
  try {
    if (request.method !== "POST") return data(null, { status: 405 });
    const { user } = await requireMobileAuth(request);
    await recordIoioActivity(user.id, "companion");
    return payload({ recorded: true });
  } catch (cause) {
    const reason = makeShelfError(cause);
    return data(error(reason), { status: reason.status });
  }
}
