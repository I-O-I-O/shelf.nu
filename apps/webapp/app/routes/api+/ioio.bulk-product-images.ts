import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { z } from "zod";
import { requireIoioStaffAccess } from "~/modules/ioio-staff/access.server";
import {
  cancelBulkImageRun,
  readBulkImageStatus,
  startBulkImageRun,
} from "~/modules/ioio-staff/bulk-image-queue.server";
import { makeShelfError } from "~/utils/error";
import {
  PermissionAction,
  PermissionEntity,
} from "~/utils/permissions/permission.data";
import { requirePermission } from "~/utils/roles.server";

const command = z.discriminatedUnion("intent", [
  z.object({ intent: z.literal("start") }),
  z.object({ intent: z.literal("cancel"), runId: z.string().uuid() }),
]);

async function authorize(args: LoaderFunctionArgs | ActionFunctionArgs) {
  const staff = await requireIoioStaffAccess(args);
  await requirePermission({
    userId: staff.userId,
    request: args.request,
    entity: PermissionEntity.asset,
    action: PermissionAction.update,
  });
  return staff;
}

const headers = { "Cache-Control": "no-store" };

export async function loader(args: LoaderFunctionArgs) {
  try {
    const { organizationId } = await authorize(args);
    const { searchParams } = new URL(args.request.url);
    return Response.json(
      {
        status: await readBulkImageStatus(
          organizationId,
          searchParams.has("missing"),
          { summary: searchParams.has("summary") }
        ),
      },
      { headers }
    );
  } catch (cause) {
    return failure(cause);
  }
}

export async function action(args: ActionFunctionArgs) {
  try {
    const { organizationId, userId } = await authorize(args);
    const form = await args.request.formData();
    const parsed = command.safeParse(Object.fromEntries(form));
    if (!parsed.success) {
      return Response.json(
        { error: "Invalid image discovery action." },
        { status: 400, headers }
      );
    }
    if (parsed.data.intent === "start")
      await startBulkImageRun(organizationId, userId);
    else await cancelBulkImageRun(organizationId, parsed.data.runId);
    return Response.json(
      {
        status: await readBulkImageStatus(organizationId, form.has("missing")),
      },
      { headers }
    );
  } catch (cause) {
    return failure(cause);
  }
}

function failure(cause: unknown) {
  if (cause instanceof Response) return cause;
  const error = makeShelfError(cause);
  return Response.json(
    {
      error:
        error.status === 403
          ? "Image discovery is available to staff only."
          : "Image discovery is temporarily unavailable.",
    },
    { status: error.status, headers }
  );
}
