import { useState } from "react";
import { MoreHorizontal } from "lucide-react";
import {
  useActionData,
  data,
  Form,
  Link,
  redirect,
  useLoaderData,
  useNavigation,
  type ActionFunctionArgs,
  type LoaderFunctionArgs,
  type MetaFunction,
} from "react-router";
import { z } from "zod";
import { AssetImage } from "~/components/assets/asset-image";
import { Button } from "~/components/shared/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "~/components/shared/dropdown";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "~/components/shared/modal";
import { PageBackLink } from "~/components/shared/page-back-link";
import { db } from "~/database/db.server";
import { serializeAssetImage } from "~/modules/asset/image-resolution";
import { ASSET_MODEL_IMAGE_SELECT } from "~/modules/asset/image-select";
import { getPhysicalUnitLabelFromTitle } from "~/modules/asset/physical-unit";
import { resolveAssetImagesForPresentation } from "~/modules/asset/service.server";
import { getSafeReturnTo } from "~/modules/booking/return-review-navigation";
import { assessReturnedEquipmentIssue } from "~/modules/ioio-staff/lab-status.server";
import { disableReturnedAssetFromUse } from "~/modules/ioio-staff/return-inspection.server";
import { completeSubmittedReturn } from "~/modules/ioio-student/return-item.server";
import { getStudentReturnIssueComment } from "~/modules/ioio-student/return-item.shared";
import { isIoioAssetHidden } from "~/modules/ioio-student/visibility.shared";
import {
  getIoioKitDisplayName,
  getIoioPhysicalUnitDisplayName,
} from "~/modules/kit/ioio-kit-presentation";
import { getCompactLocationSummary } from "~/modules/location/compact-location";
import { sendNotification } from "~/utils/emitter/send-notification.server";
import { makeShelfError } from "~/utils/error";
import { error, payload } from "~/utils/http.server";
import {
  PermissionAction,
  PermissionEntity,
} from "~/utils/permissions/permission.data";
import { requirePermission } from "~/utils/roles.server";
import { resolveUserDisplayName } from "~/utils/user";

const actionSchema = z.object({
  intent: z.enum(["mark-available", "mark-broken", "maintenance", "disable"]),
  returnTo: z.string().optional(),
  note: z.string().max(500).optional().default(""),
  affectedQuantity: z.preprocess(
    (value) => (value === "" || value === undefined ? undefined : value),
    z.coerce.number().int().positive().optional()
  ),
});

async function requireStaff({
  context,
  request,
}: Pick<LoaderFunctionArgs, "context" | "request">) {
  const { userId } = context.getSession();
  const permission = await requirePermission({
    userId,
    request,
    entity: PermissionEntity.booking,
    action: PermissionAction.update,
  });
  if (permission.role !== "ADMIN" && permission.role !== "OWNER") {
    throw new Response("Staff access required", { status: 403 });
  }
  return { ...permission, userId };
}

function locationName(
  locations: Array<{ name: string }>,
  names: string[],
  fallback: string
) {
  const accepted = new Set(names.map((name) => name.toLowerCase()));
  return (
    locations.find((location) => accepted.has(location.name.toLowerCase()))
      ?.name ?? fallback
  );
}

const RETURN_ISSUE_LABELS: Record<string, string> = {
  ITEM_MISSING: "Item missing",
  ITEM_DAMAGED: "Item damaged",
  ITEM_NOT_WORKING: "Item not working",
  PART_MISSING: "Part missing",
  WRONG_LOCATION: "Wrong location",
  LOCATION_FULL: "Location full",
  CANNOT_FIND: "Cannot find item",
  KIT_INCOMPLETE: "Kit incomplete",
  OTHER: "Other reported issue",
};

export const meta: MetaFunction<typeof loader> = () => [
  { title: "Check returned item" },
];

export async function loader({ context, params, request }: LoaderFunctionArgs) {
  const auth = await requireStaff({ context, request });
  const returnTo = getSafeReturnTo(
    new URL(request.url).searchParams.get("returnTo")
  );
  try {
    const operation = await db.ioioWriteOperation.findFirst({
      where: {
        id: params.operationId,
        organizationId: auth.organizationId,
        operationType: "RETURN_ITEM",
        status: "SUBMITTED",
      },
      select: {
        id: true,
        userId: true,
        assetId: true,
        bookingId: true,
        bookingAssetId: true,
        quantity: true,
        reportType: true,
        description: true,
        locationId: true,
        createdAt: true,
      },
    });
    if (
      !operation ||
      !operation.assetId ||
      !operation.bookingId ||
      !operation.bookingAssetId ||
      !operation.quantity
    ) {
      throw new Response("This return task is no longer available.", {
        status: 404,
      });
    }

    const [booking, member, locations] = await Promise.all([
      db.booking.findFirst({
        where: {
          id: operation.bookingId,
          organizationId: auth.organizationId,
        },
        select: {
          id: true,
          bookingAssets: {
            where: {
              id: operation.bookingAssetId,
              assetId: operation.assetId,
            },
            select: {
              id: true,
              sourceKitId: true,
              checkedOutAt: true,
              checkedInAt: true,
              asset: {
                select: {
                  id: true,
                  title: true,
                  type: true,
                  returnHandling: true,
                  ioioHidden: true,
                  assetModel: {
                    select: {
                      organizationId: true,
                      ioioHidden: true,
                      ...ASSET_MODEL_IMAGE_SELECT.assetModel.select,
                    },
                  },
                  mainImage: true,
                  mainImageStoragePath: true,
                  thumbnailImageStoragePath: true,
                  thumbnailImage: true,
                  notes: {
                    take: 5,
                    orderBy: { createdAt: "desc" },
                    select: { content: true, type: true, createdAt: true },
                  },
                },
              },
            },
          },
        },
      }),
      db.teamMember.findFirst({
        where: {
          organizationId: auth.organizationId,
          userId: operation.userId,
          deletedAt: null,
        },
        select: {
          name: true,
          user: {
            select: {
              displayName: true,
              firstName: true,
              lastName: true,
            },
          },
        },
      }),
      db.location.findMany({
        where: { organizationId: auth.organizationId },
        select: { id: true, name: true, parentId: true },
      }),
    ]);
    const bookingAsset = booking?.bookingAssets[0];
    if (!bookingAsset || bookingAsset.checkedInAt) {
      throw new Response("This return task is already completed.", {
        status: 409,
      });
    }

    const kit = bookingAsset.sourceKitId
      ? await db.kit.findFirst({
          where: {
            organizationId: auth.organizationId,
            id: bookingAsset.sourceKitId,
          },
          select: { id: true, name: true },
        })
      : null;
    const isProblem = operation.reportType !== "RETURN_ITEM";
    const isKit = Boolean(bookingAsset.sourceKitId);
    const returnToReturnZone =
      bookingAsset.asset.returnHandling === "RETURN_TO_RETURN_ZONE";
    const unitLabel =
      isKit || bookingAsset.asset.type === "INDIVIDUAL"
        ? getPhysicalUnitLabelFromTitle(bookingAsset.asset.title)
        : null;
    const displayTitle =
      isKit || bookingAsset.asset.type === "INDIVIDUAL"
        ? getIoioPhysicalUnitDisplayName({
            logicalProductName: kit
              ? getIoioKitDisplayName(kit)
              : bookingAsset.asset.title,
            unitNumber: unitLabel,
            missingUnitLabel: "Unit number missing",
          })
        : bookingAsset.asset.title;
    const memberName = resolveUserDisplayName(member?.user) || member?.name;
    const locationById = new Map(
      locations.map((location) => [location.id, location])
    );
    const actualLocationNames: string[] = [];
    const visitedLocationIds = new Set<string>();
    let currentLocation = operation.locationId
      ? locationById.get(operation.locationId)
      : undefined;
    while (currentLocation && !visitedLocationIds.has(currentLocation.id)) {
      visitedLocationIds.add(currentLocation.id);
      actualLocationNames.unshift(currentLocation.name);
      currentLocation = currentLocation.parentId
        ? locationById.get(currentLocation.parentId)
        : undefined;
    }
    const locationSummary = getCompactLocationSummary(actualLocationNames);
    const actualLocation = [locationSummary.room, locationSummary.storageLabel]
      .filter(Boolean)
      .join(" · ");

    const [resolvedAsset] = await resolveAssetImagesForPresentation([
      bookingAsset.asset,
    ]);
    const resolvedImage = serializeAssetImage(resolvedAsset);
    return data(
      payload({
        task: {
          id: operation.id,
          assetId: bookingAsset.asset.id,
          title: displayTitle,
          image: {
            mainImage: resolvedImage.mainImage,
            thumbnailImage: resolvedImage.thumbnailImage,
          },
          isKit,
          isProblem,
          isHidden: isIoioAssetHidden(bookingAsset.asset, auth.organizationId),
          quantity: operation.quantity,
          assetType: bookingAsset.asset.type,
          recentNotes: bookingAsset.asset.notes,
          returnedBy: memberName || "Shelf user",
          returnedAt: operation.createdAt,
          studentComment: getStudentReturnIssueComment(operation.description),
          issueType: isProblem
            ? (operation.reportType
                ? RETURN_ISSUE_LABELS[operation.reportType]
                : undefined) ?? "Reported issue"
            : null,
          returnTo,
          expectedLocation:
            actualLocation ||
            (isProblem
              ? locationName(
                  locations,
                  [
                    "Problem / Broken Zone",
                    "Problem / Repair Zone",
                    "Problem Zone",
                  ],
                  "Problem / Broken Zone"
                )
              : returnToReturnZone
              ? locationName(
                  locations,
                  [
                    "Kit Return Zone",
                    "IOIO Return Zone",
                    "Return Zone",
                    "Return Section",
                    "Returns Area",
                  ],
                  "Return section"
                )
              : "Assigned storage location"),
        },
      })
    );
  } catch (cause) {
    if (cause instanceof Response) throw cause;
    const reason = makeShelfError(cause, { userId: auth.userId });
    throw data(error(reason), { status: reason.status });
  }
}

export async function action({ context, params, request }: ActionFunctionArgs) {
  const auth = await requireStaff({ context, request });
  let submittedIntent: z.infer<typeof actionSchema>["intent"] | undefined;
  let submittedNote = "";
  try {
    const {
      intent,
      returnTo: submittedReturnTo,
      note,
      affectedQuantity,
    } = actionSchema.parse(Object.fromEntries(await request.formData()));
    submittedIntent = intent;
    submittedNote = note;
    const returnTo = getSafeReturnTo(submittedReturnTo ?? null);
    const operation = await db.ioioWriteOperation.findFirst({
      where: {
        id: params.operationId,
        organizationId: auth.organizationId,
        operationType: "RETURN_ITEM",
        status: "SUBMITTED",
      },
      select: {
        id: true,
        assetId: true,
        reportType: true,
        quantity: true,
      },
    });
    if (!operation) {
      throw new Error("This return task is no longer available.");
    }
    const isIssueReturn = operation.reportType !== "RETURN_ITEM";
    const assessmentCondition =
      intent === "maintenance"
        ? "UNDER_MAINTENANCE"
        : intent === "mark-broken" || intent === "disable"
        ? "BROKEN"
        : "AVAILABLE";
    if (
      isIssueReturn &&
      assessmentCondition !== "AVAILABLE" &&
      operation.assetId
    ) {
      const asset = await db.asset.findFirst({
        where: { id: operation.assetId, organizationId: auth.organizationId },
        select: { type: true, quantity: true },
      });
      if (
        !asset ||
        (asset.type === "QUANTITY_TRACKED" &&
          (!affectedQuantity ||
            !operation.quantity ||
            affectedQuantity > operation.quantity ||
            affectedQuantity > (asset.quantity ?? 0)))
      ) {
        throw new Error(
          `Enter a quantity from 1 to ${Math.min(
            operation.quantity ?? 0,
            asset?.quantity ?? operation.quantity ?? 0
          )} for the affected units.`
        );
      }
    }
    await completeSubmittedReturn(
      {
        operationId: operation.id,
        keepProblemReportOpen: isIssueReturn,
      },
      { context, request, auth }
    );

    if (isIssueReturn) {
      await assessReturnedEquipmentIssue({
        returnOperationId: operation.id,
        organizationId: auth.organizationId,
        staffUserId: auth.userId,
        condition: assessmentCondition,
        affectedQuantity,
        note,
      });
    } else if (intent === "disable") {
      if (!operation.assetId) {
        throw new Error("The returned item could not be identified.");
      }
      await disableReturnedAssetFromUse({
        assetId: operation.assetId,
        organizationId: auth.organizationId,
        userId: auth.userId,
        note,
        quantity: affectedQuantity,
        returnedQuantity: operation.quantity ?? undefined,
      });
    }
    sendNotification({
      title: isIssueReturn
        ? intent === "maintenance"
          ? "Equipment marked under maintenance"
          : intent === "mark-broken" || intent === "disable"
          ? "Equipment confirmed broken"
          : "Issue resolved; equipment returned to service"
        : intent === "disable"
        ? "Equipment removed from service"
        : "Return checked",
      message: note || "The return inspection has been recorded.",
      icon: { name: "success", variant: "success" },
      senderId: auth.userId,
    });
    return redirect(returnTo);
  } catch (cause) {
    if (cause instanceof Response) throw cause;
    const reason = makeShelfError(cause, { userId: auth.userId });
    return data(
      {
        ok: false as const,
        error: reason.message,
        intent: submittedIntent,
        note: submittedNote,
      },
      { status: reason.status }
    );
  }
}

export default function ReturnCheckPage() {
  const { task } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const navigation = useNavigation();
  const [disableDialogOpen, setDisableDialogOpen] = useState(false);
  const isSubmitting = navigation.state !== "idle";
  const backLabel = task.returnTo.startsWith("/bookings")
    ? "Back to Loans"
    : "Back to Operations";
  return (
    <main className="mx-auto max-w-2xl space-y-5">
      <PageBackLink to={task.returnTo}>{backLabel}</PageBackLink>
      <header>
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-red-700">
          Staff return check
        </p>
        <h1 className="mt-1 text-3xl font-black tracking-tight text-gray-950">
          <Link
            to={`/assets/${task.assetId}`}
            className="hover:text-red-800 hover:underline"
          >
            {task.title}
          </Link>
        </h1>
      </header>
      {task.isHidden ? (
        <p
          role="status"
          className="rounded-xl border border-gray-200 bg-gray-50 px-4 py-3 text-sm font-semibold text-gray-800"
        >
          Hidden from students. Checking this return will not make the product
          visible again.
        </p>
      ) : null}
      <section className="rounded-3xl border border-gray-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap gap-4">
          <Link
            to={`/assets/${task.assetId}`}
            aria-label={`Open asset: ${task.title}`}
            className="size-24 shrink-0 overflow-hidden rounded-2xl bg-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-700"
          >
            <AssetImage
              asset={{
                id: task.assetId,
                mainImage: task.image.mainImage,
                thumbnailImage: task.image.thumbnailImage,
                assetModel: null,
              }}
              alt={`Image of ${task.title}`}
              useThumbnail={false}
              className="size-full"
            />
          </Link>
          <dl className="grid min-w-0 flex-1 content-start gap-x-5 gap-y-2 text-sm sm:grid-cols-2">
            <div>
              <dt className="font-semibold text-gray-500">Returned by</dt>
              <dd className="font-bold text-gray-950">{task.returnedBy}</dd>
            </div>
            <div>
              <dt className="font-semibold text-gray-500">Returned</dt>
              <dd className="font-bold text-gray-950">
                {new Date(task.returnedAt).toLocaleDateString()}
              </dd>
            </div>
            {!task.isProblem ? (
              <div>
                <dt className="font-semibold text-gray-500">Status</dt>
                <dd className="font-bold text-amber-800">
                  Waiting for staff check
                </dd>
              </div>
            ) : null}
            <div className="sm:col-span-2">
              <dt className="font-semibold text-gray-500">Current location</dt>
              <dd className="break-words font-bold text-gray-950">
                {task.expectedLocation}
              </dd>
            </div>
          </dl>
        </div>
        {task.issueType ? (
          <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-sm">
            <p className="font-semibold text-amber-800">Reported problem</p>
            <p className="mt-1 font-bold text-amber-950">{task.issueType}</p>
          </div>
        ) : null}
        {task.studentComment ? (
          <div className="mt-4 rounded-2xl bg-gray-50 p-3 text-sm text-gray-700">
            <p className="font-bold text-gray-950">Student comment</p>
            <p className="mt-1 whitespace-pre-wrap">{task.studentComment}</p>
          </div>
        ) : null}
        {task.recentNotes.length ? (
          <div className="mt-4 rounded-2xl border border-gray-200 p-3 text-sm text-gray-700">
            <p className="font-bold text-gray-950">Recent equipment notes</p>
            <ul className="mt-2 space-y-2">
              {task.recentNotes.map((note, index) => (
                <li key={`${note.createdAt}-${index}`}>
                  <span className="font-semibold">{note.type}</span>
                  <span className="ml-2 text-xs text-gray-500">
                    {new Date(note.createdAt).toLocaleDateString()}
                  </span>
                  <p className="whitespace-pre-wrap">{note.content}</p>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {actionData &&
        "ok" in actionData &&
        !actionData.ok &&
        actionData.intent === "mark-available" ? (
          <p
            role="alert"
            className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-800"
          >
            {actionData.error}
          </p>
        ) : null}
        {task.isProblem ? (
          <div className="mt-5 space-y-3 border-t border-gray-100 pt-4">
            <p className="text-sm font-semibold text-gray-800">
              Assess this return before it can be borrowed again.
            </p>
            <Form method="post" className="space-y-3">
              <input type="hidden" name="returnTo" value={task.returnTo} />
              {task.assetType === "QUANTITY_TRACKED" ? (
                <label className="block max-w-xs text-sm font-semibold text-gray-800">
                  Affected units (of {task.quantity} returned)
                  <input
                    type="number"
                    name="affectedQuantity"
                    min={1}
                    max={task.quantity}
                    defaultValue={task.quantity}
                    required
                    className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-200"
                  />
                </label>
              ) : null}
              <label className="block text-sm font-semibold text-gray-800">
                Staff assessment note (optional)
                <textarea
                  name="note"
                  maxLength={500}
                  rows={2}
                  className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 font-normal focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-200"
                />
              </label>
              {actionData && "ok" in actionData && !actionData.ok ? (
                <p
                  role="alert"
                  className="rounded-lg bg-red-50 p-3 text-sm text-red-800"
                >
                  {actionData.error}
                </p>
              ) : null}
              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  type="submit"
                  name="intent"
                  value="mark-available"
                  variant="secondary"
                  disabled={isSubmitting}
                >
                  Resolve issue and make available
                </Button>
                <Button
                  type="submit"
                  name="intent"
                  value="maintenance"
                  variant="secondary"
                  disabled={isSubmitting}
                >
                  Mark under maintenance
                </Button>
                <Button
                  type="submit"
                  name="intent"
                  value="mark-broken"
                  variant="danger"
                  disabled={isSubmitting}
                >
                  Confirm broken
                </Button>
              </div>
            </Form>
          </div>
        ) : (
          <div className="mt-5 flex flex-wrap items-center justify-end gap-2 border-t border-gray-100 pt-4">
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label={`Return actions for ${task.title}`}
                  disabled={isSubmitting}
                  className="inline-flex size-10 items-center justify-center rounded-lg border border-gray-300 bg-white text-gray-700 hover:border-red-300 hover:text-red-800 focus:outline-none focus:ring-2 focus:ring-primary-300 disabled:opacity-50"
                >
                  <MoreHorizontal className="size-5" aria-hidden="true" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48 p-1">
                <DropdownMenuItem
                  onSelect={() => setDisableDialogOpen(true)}
                  className="text-red-800 focus:bg-red-50"
                >
                  Remove from service
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Form method="post">
              <input type="hidden" name="intent" value="mark-available" />
              <input type="hidden" name="returnTo" value={task.returnTo} />
              <Button type="submit" disabled={isSubmitting}>
                Mark checked
              </Button>
            </Form>
          </div>
        )}
      </section>
      <AlertDialog open={disableDialogOpen} onOpenChange={setDisableDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Remove {task.title} from service?
            </AlertDialogTitle>
            <AlertDialogDescription>
              The return will be checked and this item will be marked broken,
              removed from borrowing, and added to Reported issues.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <Form method="post" className="space-y-4">
            <input type="hidden" name="intent" value="disable" />
            <input type="hidden" name="returnTo" value={task.returnTo} />
            {task.assetType === "QUANTITY_TRACKED" ? (
              <label className="block text-sm font-semibold text-gray-800">
                Affected units (of {task.quantity} returned)
                <input
                  type="number"
                  name="affectedQuantity"
                  min={1}
                  max={task.quantity}
                  defaultValue={task.quantity}
                  required
                  className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-200"
                />
              </label>
            ) : null}
            <label className="block text-sm font-semibold text-gray-800">
              Optional note
              <textarea
                name="note"
                defaultValue={
                  actionData &&
                  "ok" in actionData &&
                  !actionData.ok &&
                  actionData.intent === "disable"
                    ? actionData.note
                    : ""
                }
                maxLength={500}
                rows={3}
                className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 font-normal focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-200"
              />
            </label>
            {actionData &&
            "ok" in actionData &&
            !actionData.ok &&
            actionData.intent === "disable" ? (
              <p role="alert" className="text-sm text-red-800">
                {actionData.error}
              </p>
            ) : null}
            <AlertDialogFooter>
              <AlertDialogCancel asChild>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={isSubmitting}
                >
                  Cancel
                </Button>
              </AlertDialogCancel>
              <Button type="submit" variant="danger" disabled={isSubmitting}>
                Remove from service
              </Button>
            </AlertDialogFooter>
          </Form>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  );
}
