import type { ActionFunctionArgs } from "react-router";
import { recordIoioActivity } from "~/modules/ioio-lifecycle/activity.server";
import { SERVER_URL } from "~/utils/env";

export async function action({ request, context }: ActionFunctionArgs) {
  if (
    request.method !== "POST" ||
    request.headers.get("origin") !== new URL(SERVER_URL).origin
  )
    return new Response(null, { status: 403 });
  const { userId } = context.getSession();
  await recordIoioActivity(userId, "web");
  return new Response(null, { status: 204 });
}
