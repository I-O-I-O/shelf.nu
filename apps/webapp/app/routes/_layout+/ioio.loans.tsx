import { randomUUID } from "node:crypto";
import type { Dispatch, FormEvent, ReactNode, SetStateAction } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Popover,
  PopoverContent,
  PopoverPortal,
  PopoverTrigger,
} from "@radix-ui/react-popover";
import {
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  CircleHelp,
  Clock3,
  MapPin,
} from "lucide-react";
import {
  Link,
  Form,
  useActionData,
  useFetcher,
  useLoaderData,
  useLocation,
  useRevalidator,
} from "react-router";
import {
  data,
  type ActionFunctionArgs,
  type LoaderFunctionArgs,
  type MetaFunction,
} from "react-router";
import { z } from "zod";
import { AssetImage } from "~/components/assets/asset-image";
import type { AssetForThumbnail } from "~/components/assets/asset-image/types";
import {
  formatBookedQuantityTitle,
  getLoanStatusLabel,
} from "~/components/booking/loan-presentation";
import {
  formatStudentDateOnly,
  formatStudentLabel,
  SectionHeading,
} from "~/components/ioio-student/student-ui";
import { Dialog, DialogPortal } from "~/components/layout/dialog";
import { CodeScanner } from "~/components/scanner/code-scanner";
import { db } from "~/database/db.server";
import { resolveAssetImagesForPresentation } from "~/modules/asset/service.server";
import { getPickupLocationDisplay } from "~/modules/ioio-staff/pickup-zone.server";
import {
  getPreparationCancellationLabel,
  formatPickupHours,
  getPreparationPickupDeadline,
  IOIO_OPENING_HOURS_GUIDANCE,
  PREPARATION_PICKUP_EXPIRED_COMMENT,
} from "~/modules/ioio-staff/preparation";
import {
  cancelStudentPreparationRequest,
  confirmStudentPreparationPickup,
  validateStudentPreparationPickup,
} from "~/modules/ioio-staff/preparation.server";
import { assertAnnualAccessApproved } from "~/modules/ioio-student/annual-access.server";
import { isIoioExtensionAvailable } from "~/modules/ioio-student/availability.server";
import { addCalendarDaysUtcEnd } from "~/modules/ioio-student/date-range";
import { sendLoanEmail } from "~/modules/ioio-student/loan-email.server";
import { splitStudentLoanSections } from "~/modules/ioio-student/my-loans";
import {
  cancelReturnItem,
  prepareReturnItem,
  submitReturnItem,
} from "~/modules/ioio-student/return-item.server";
import { requireIoioBorrowerAccess } from "~/modules/ioio-student/route.server";
import { getMyStudentLoans } from "~/modules/ioio-student/service.server";
import { getIoioPhysicalUnitDisplayName } from "~/modules/kit/ioio-kit-presentation";
import { normalizeQrScanValue } from "~/modules/qr/normalize-scan-value";
import { getWorkingHoursForOrganization } from "~/modules/working-hours/service.server";
import { getClientHint } from "~/utils/client-hints";
import { makeShelfError } from "~/utils/error";
import { error, payload } from "~/utils/http.server";
import { resolveStorageImageUrl } from "~/utils/storage.server";

const extensionSchema = z.object({
  intent: z.literal("request-extension"),
  bookingId: z.string().min(1),
  bookingAssetId: z.string().min(1),
  message: z.string().trim().max(1000).optional(),
});

const loanActionSchema = z.discriminatedUnion("intent", [
  extensionSchema,
  z.object({
    intent: z.literal("validate-pickup"),
    operationId: z.string().min(1),
    verificationValue: z.string().trim().optional(),
  }),
  z.object({
    intent: z.literal("confirm-pickup"),
    operationId: z.string().min(1),
    verificationValue: z.string().trim().optional(),
  }),
  z.object({
    intent: z.literal("cancel-preparation-request"),
    operationId: z.string().min(1),
  }),
  z.object({
    intent: z.literal("cancel-borrow-request"),
    operationId: z.string().min(1),
  }),
  z.object({
    intent: z.literal("prepare-return"),
    bookingId: z.string().min(1),
    bookingAssetId: z.string().min(1),
    assetId: z.string().min(1),
    quantity: z.coerce.number().int().min(1),
  }),
  z.object({
    intent: z.literal("submit-return"),
    confirmationToken: z.string().uuid(),
    quantity: z.coerce.number().int().min(1),
  }),
  z.object({
    intent: z.literal("cancel-return"),
    confirmationToken: z.string().uuid(),
  }),
]);

export const meta: MetaFunction<typeof loader> = () => [{ title: "My loans" }];

export async function loader({ context, request }: LoaderFunctionArgs) {
  const { userId, organizationId } = await requireIoioBorrowerAccess({
    context,
    request,
  });
  try {
    const loans = await getMyStudentLoans({
      organizationId,
      userId,
      includePast: true,
    });
    const [
      borrowRequests,
      extensionRequests,
      pendingReturnOperations,
      pendingProblemReports,
      preparationOperations,
    ] = await Promise.all([
      db.ioioWriteOperation.findMany({
        where: {
          organizationId,
          userId,
          operationType: "BORROW_ITEM",
          status: { in: ["PENDING_APPROVAL", "REJECTED"] },
        },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          assetId: true,
          quantity: true,
          from: true,
          to: true,
          status: true,
          reviewComment: true,
        },
      }),
      db.ioioWriteOperation.findMany({
        where: {
          organizationId,
          userId,
          operationType: "IOIO_EXTENSION_REQUEST",
          status: { in: ["PENDING_APPROVAL", "APPROVED", "REJECTED"] },
        },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          bookingId: true,
          bookingAssetId: true,
          to: true,
          status: true,
          reviewComment: true,
          reviewedByUserId: true,
        },
      }),
      db.ioioWriteOperation.findMany({
        where: {
          organizationId,
          userId,
          operationType: "RETURN_ITEM",
          status: "SUBMITTED",
        },
        select: {
          bookingId: true,
          bookingAssetId: true,
          assetId: true,
          quantity: true,
          reportType: true,
        },
      }),
      db.ioioWriteOperation.findMany({
        where: {
          organizationId,
          userId,
          operationType: "REPORT_PROBLEM",
          source: "IOIO_STUDENT_RETURN",
          status: "SUCCEEDED",
        },
        select: { bookingAssetId: true },
      }),
      db.ioioWriteOperation.findMany({
        where: {
          organizationId,
          userId,
          operationType: "IOIO_PREPARATION",
          status: {
            in: [
              "PENDING_PREPARATION",
              "ASSIGNING",
              "READY_FOR_PICKUP",
              "CANCELLED",
              "CANCELLED_PICKUP",
              "DECLINED",
            ],
          },
          OR: [
            {
              status: {
                in: ["PENDING_PREPARATION", "ASSIGNING", "READY_FOR_PICKUP"],
              },
            },
            { reviewComment: { startsWith: "Cancelled by Student." } },
            {
              reviewComment: { startsWith: PREPARATION_PICKUP_EXPIRED_COMMENT },
            },
          ],
        },
        select: {
          id: true,
          source: true,
          assetId: true,
          quantity: true,
          createdAt: true,
          from: true,
          to: true,
          bookingId: true,
          bookingAssetId: true,
          status: true,
          locationId: true,
          reviewComment: true,
          reviewedAt: true,
        },
      }),
    ]);
    const workingHours = await getWorkingHoursForOrganization(organizationId);
    const preparationRequestAssets = await db.asset.findMany({
      where: {
        organizationId,
        id: {
          in: preparationOperations
            .filter(
              (operation) =>
                operation.source === "IOIO_PREPARATION_REQUEST" ||
                operation.status === "CANCELLED_PICKUP" ||
                operation.reviewComment?.includes("Staff confirmed put back.")
            )
            .map((operation) => operation.assetId)
            .filter((id): id is string => Boolean(id)),
        },
      },
      select: {
        id: true,
        title: true,
        type: true,
        sequentialId: true,
        mainImage: true,
        thumbnailImage: true,
        mainImageStoragePath: true,
        thumbnailImageStoragePath: true,
        assetModel: {
          select: {
            name: true,
            image: true,
            thumbnailImage: true,
            imageStoragePath: true,
            thumbnailImageStoragePath: true,
          },
        },
        assetKits: {
          select: {
            kit: {
              select: {
                name: true,
                image: true,
                imageExpiration: true,
                imageStoragePath: true,
              },
            },
          },
          take: 1,
        },
      },
    });
    const resolvedPreparationRequestAssets =
      await resolveAssetImagesForPresentation(preparationRequestAssets);
    const preparationRequestAssetById = new Map(
      resolvedPreparationRequestAssets.map((asset) => [asset.id, asset])
    );
    const preparationRequests = preparationOperations
      .filter(
        (operation) =>
          operation.source === "IOIO_PREPARATION_REQUEST" &&
          operation.status === "PENDING_PREPARATION"
      )
      .map((operation) => {
        const asset = preparationRequestAssetById.get(operation.assetId ?? "");
        return {
          id: operation.id,
          title:
            asset?.assetModel?.name ??
            asset?.assetKits[0]?.kit.name ??
            asset?.title ??
            "Equipment",
          asset: asset
            ? {
                id: asset.id,
                mainImage: asset.mainImage,
                thumbnailImage: asset.thumbnailImage,
                assetModel: asset.assetModel,
                kitImage: asset.assetKits[0]?.kit.image ?? null,
                kitThumbnailImage: null,
              }
            : null,
          quantity: operation.quantity ?? 1,
          createdAt: operation.createdAt,
          pickupHours: formatPickupHours(workingHours),
        };
      });
    const preparationWithPickup = await Promise.all(
      preparationOperations
        .filter((operation) =>
          ["PENDING_PREPARATION", "READY_FOR_PICKUP"].includes(operation.status)
        )
        .map(async (operation) => {
          const pickupLocation = operation.locationId
            ? await getPickupLocationDisplay({
                organizationId,
                locationId: operation.locationId,
              })
            : null;
          return {
            ...operation,
            pickupLocation: pickupLocation?.label ?? null,
            pickupRoomName: pickupLocation?.roomName ?? null,
            pickupZoneName: pickupLocation?.zoneName ?? null,
            pickupHours: formatPickupHours(workingHours),
          };
        })
    );
    const physicalCancellationOperations = preparationOperations.filter(
      (operation) =>
        operation.status === "CANCELLED_PICKUP" ||
        operation.reviewComment?.includes("Staff confirmed put back.")
    );
    const physicalCancellationBookingIds = new Set(
      physicalCancellationOperations
        .map((operation) => operation.bookingId)
        .filter((id): id is string => Boolean(id))
    );
    const cancelledPreparationHistoryOperations = preparationOperations.filter(
      (operation) => {
        if (
          operation.status !== "CANCELLED" &&
          operation.status !== "CANCELLED_PICKUP" &&
          operation.status !== "DECLINED"
        ) {
          return false;
        }
        if (operation.status === "DECLINED") {
          return operation.source === "IOIO_PREPARATION_REQUEST";
        }
        const wasStudentCancelled = operation.reviewComment?.startsWith(
          "Cancelled by Student."
        );
        const pickupExpired = operation.reviewComment?.startsWith(
          PREPARATION_PICKUP_EXPIRED_COMMENT
        );
        if (!wasStudentCancelled && !pickupExpired) {
          return false;
        }
        if (
          operation.source === "IOIO_PREPARATION_REQUEST" &&
          operation.bookingId &&
          physicalCancellationBookingIds.has(operation.bookingId)
        ) {
          return false;
        }
        if (
          operation.source !== "IOIO_PREPARATION_REQUEST" &&
          operation.bookingId &&
          !physicalCancellationOperations.some(
            (physical) => physical.id === operation.id
          )
        ) {
          return false;
        }
        return true;
      }
    );
    const cancelledPreparationHistory =
      cancelledPreparationHistoryOperations.map((operation) => {
        const asset = preparationRequestAssetById.get(operation.assetId ?? "");
        const displayName = asset
          ? getIoioPhysicalUnitDisplayName({
              logicalProductName:
                asset.assetModel?.name ??
                asset.assetKits[0]?.kit.name ??
                (asset.type === "INDIVIDUAL"
                  ? asset.title.replace(/\s+#\d+\s*$/u, "")
                  : asset.title),
              unitNumber:
                asset.type === "INDIVIDUAL"
                  ? asset.title.match(/(?:^|\s)(#\d+)\s*$/u)?.[1] ??
                    asset.sequentialId
                  : null,
              missingUnitLabel: "Unit number missing",
            })
          : "Equipment";
        return {
          id: operation.id,
          title: displayName,
          cancelledAt: operation.reviewedAt ?? operation.createdAt,
          status: operation.status,
          statusLabel:
            operation.status === "DECLINED"
              ? "Declined by Staff"
              : getPreparationCancellationLabel(operation.reviewComment),
          message:
            operation.status === "DECLINED" ? operation.reviewComment : null,
          pickupLocation: operation.locationId
            ? getPickupLocationDisplay({
                organizationId,
                locationId: operation.locationId,
              })
            : Promise.resolve(null),
          asset: asset
            ? {
                id: asset.id,
                mainImage: asset.mainImage,
                thumbnailImage: asset.thumbnailImage,
                assetModel: asset.assetModel,
                kitImage: asset.assetKits[0]?.kit.image ?? null,
              }
            : null,
        };
      });
    const resolvedCancelledPreparationHistory = await Promise.all(
      cancelledPreparationHistory.map(async (entry) => ({
        ...entry,
        pickupLocation: (await entry.pickupLocation)?.label ?? null,
      }))
    );
    const returnZoneRecord = await db.location.findFirst({
      where: {
        organizationId,
        name: {
          in: [
            "Kit Return Zone",
            "IOIO Return Zone",
            "Return Zone",
            "Return Section",
            "Returns Area",
          ],
        },
      },
      select: {
        id: true,
        imageUrl: true,
        thumbnailUrl: true,
        imageStoragePath: true,
        thumbnailImageStoragePath: true,
      },
    });
    const returnZone = returnZoneRecord
      ? {
          ...(await getPickupLocationDisplay({
            organizationId,
            locationId: returnZoneRecord.id,
          })),
          image: await resolveStorageImageUrl({
            bucketName: "files",
            objectPath:
              returnZoneRecord.thumbnailImageStoragePath ??
              returnZoneRecord.imageStoragePath,
            legacyUrl:
              returnZoneRecord.thumbnailUrl ?? returnZoneRecord.imageUrl,
            isPublic: true,
          }),
        }
      : null;
    const reviewerIds = extensionRequests
      .map((request) => request.reviewedByUserId)
      .filter((id): id is string => Boolean(id));
    const reviewers = reviewerIds.length
      ? await db.user.findMany({
          where: { id: { in: reviewerIds } },
          select: {
            id: true,
            displayName: true,
            firstName: true,
            lastName: true,
            email: true,
          },
        })
      : [];
    const reviewerById = new Map(
      reviewers.map((reviewer) => [reviewer.id, reviewer])
    );
    const pendingExtensions = extensionRequests.map((request) => ({
      ...request,
      reviewer: request.reviewedByUserId
        ? reviewerById.get(request.reviewedByUserId) ?? null
        : null,
    }));
    const pendingReturnBookingAssetIds = pendingReturnOperations
      .map((operation) => operation.bookingAssetId)
      .filter((id): id is string => Boolean(id));
    const pendingReturnBookingAssets = pendingReturnBookingAssetIds.length
      ? await db.bookingAsset.findMany({
          where: {
            id: { in: pendingReturnBookingAssetIds },
            booking: { organizationId },
          },
          select: {
            id: true,
            checkedInAt: true,
            asset: { select: { returnHandling: true } },
          },
        })
      : [];
    const pendingReturnBookingAssetById = new Map(
      pendingReturnBookingAssets.map((bookingAsset) => [
        bookingAsset.id,
        bookingAsset,
      ])
    );
    const pendingReturns = pendingReturnOperations.filter((operation) => {
      const bookingAsset = operation.bookingAssetId
        ? pendingReturnBookingAssetById.get(operation.bookingAssetId)
        : null;
      if (bookingAsset?.checkedInAt) return false;
      return (
        operation.reportType !== "RETURN_ITEM" ||
        bookingAsset?.asset.returnHandling === "RETURN_TO_RETURN_ZONE"
      );
    });
    const cancelledPickupBookingAssetIds = new Set(
      preparationOperations
        .filter((operation) => operation.status === "CANCELLED_PICKUP")
        .map((operation) => operation.bookingAssetId)
        .filter((id): id is string => Boolean(id))
    );
    const pendingPreparationBookingIds = new Set(
      preparationOperations
        .filter(
          (operation) =>
            operation.source === "IOIO_PREPARATION_REQUEST" &&
            ["PENDING_PREPARATION", "ASSIGNING"].includes(operation.status) &&
            operation.bookingId
        )
        .map((operation) => operation.bookingId as string)
    );
    const studentVisibleLoans = loans
      .filter((loan) => !pendingPreparationBookingIds.has(loan.id))
      .map((loan) => ({
        ...loan,
        bookingAssets: loan.bookingAssets.filter(
          (bookingAsset) => !cancelledPickupBookingAssetIds.has(bookingAsset.id)
        ),
      }))
      .filter((loan) => loan.bookingAssets.length > 0);
    return data(
      payload({
        loans: studentVisibleLoans,
        pendingExtensions,
        pendingReturns,
        pendingProblemReports,
        preparationOperations: preparationWithPickup,
        preparationRequests,
        borrowRequests: await Promise.all(
          borrowRequests.map(async (operation) => {
            const asset = operation.assetId
              ? await db.asset.findFirst({
                  where: { id: operation.assetId, organizationId },
                  select: { title: true },
                })
              : null;
            return { ...operation, title: asset?.title ?? "Equipment" };
          })
        ),
        cancelledPreparationHistory: resolvedCancelledPreparationHistory,
        returnZone,
        reportSubmitted:
          new URL(request.url).searchParams.get("report") === "submitted",
      })
    );
  } catch (cause) {
    const reason = makeShelfError(cause, { userId });
    throw data(error(reason), { status: reason.status });
  }
}

export async function action({ context, request }: ActionFunctionArgs) {
  const auth = await requireIoioBorrowerAccess({ context, request });
  const { userId } = auth;
  try {
    const parsed = loanActionSchema.parse(
      Object.fromEntries(await request.formData())
    );
    if (parsed.intent === "validate-pickup") {
      const validation = await validateStudentPreparationPickup({
        organizationId: auth.organizationId,
        operationId: parsed.operationId,
        borrowerUserId: userId,
        verificationValue: parsed.verificationValue,
      });
      return data({
        ok: true as const,
        intent: "pickup-validated" as const,
        inputValue: parsed.verificationValue ?? "",
        validation,
      });
    }
    if (parsed.intent === "confirm-pickup") {
      let pickup;
      try {
        pickup = await confirmStudentPreparationPickup({
          organizationId: auth.organizationId,
          operationId: parsed.operationId,
          borrowerUserId: userId,
          hints: getClientHint(request),
          verificationValue: parsed.verificationValue,
        });
      } catch (cause) {
        const reason = makeShelfError(cause, { userId });
        const status = reason.status;
        if (status !== undefined && status >= 400 && status < 500) {
          return data(
            { ok: false as const, error: reason.message },
            { status }
          );
        }
        throw cause;
      }
      return data({
        ok: true as const,
        intent: "pickup-confirmed" as const,
        result: pickup,
      });
    }
    if (parsed.intent === "cancel-preparation-request") {
      try {
        const result = await cancelStudentPreparationRequest({
          organizationId: auth.organizationId,
          operationId: parsed.operationId,
          borrowerUserId: userId,
          hints: getClientHint(request),
        });
        return data({
          ok: true as const,
          intent: "preparation-cancelled" as const,
          result,
        });
      } catch (cause) {
        const reason = makeShelfError(cause, { userId });
        const requestChanged =
          /cannot be cancelled at the current state|can no longer be cancelled|already changing|no longer open/iu.test(
            reason.message
          );
        return data(
          {
            ok: false as const,
            error: requestChanged
              ? "This request changed while you were cancelling it. Refresh My Loans and try again."
              : reason.message,
          },
          { status: reason.status ?? 400 }
        );
      }
    }
    if (parsed.intent === "cancel-borrow-request") {
      const cancelled = await db.ioioWriteOperation.updateMany({
        where: {
          id: parsed.operationId,
          organizationId: auth.organizationId,
          userId,
          operationType: "BORROW_ITEM",
          status: "PENDING_APPROVAL",
        },
        data: {
          status: "CANCELLED",
          completedAt: new Date(),
          reviewComment: "Cancelled by Student.",
        },
      });
      if (cancelled.count !== 1) {
        throw new Error("This request is no longer waiting for approval.");
      }
      return data({
        ok: true as const,
        intent: "borrow-request-cancelled" as const,
      });
    }
    if (parsed.intent === "prepare-return") {
      return data({
        ok: true as const,
        intent: "return-prepared" as const,
        proposal: await prepareReturnItem(
          {
            booking_id: parsed.bookingId,
            booking_asset_id: parsed.bookingAssetId,
            asset_id: parsed.assetId,
            quantity: parsed.quantity,
          },
          { context, request, auth }
        ),
      });
    }
    if (parsed.intent === "submit-return") {
      return data({
        ok: true as const,
        intent: "return-submitted" as const,
        result: await submitReturnItem(parsed, { context, request, auth }),
      });
    }
    if (parsed.intent === "cancel-return") {
      return data({
        ok: true as const,
        intent: "return-cancelled" as const,
        result: await cancelReturnItem(parsed.confirmationToken, {
          context,
          request,
          auth,
        }),
      });
    }
    await assertAnnualAccessApproved({
      organizationId: auth.organizationId,
      userId,
      role: auth.role,
    });
    const teamMembers = await db.teamMember.findMany({
      where: { organizationId: auth.organizationId, userId, deletedAt: null },
      select: { id: true },
    });
    const booking = await db.booking.findFirst({
      where: {
        id: parsed.bookingId,
        organizationId: auth.organizationId,
        status: { in: ["ONGOING", "OVERDUE"] },
        OR: [
          { custodianUserId: userId },
          ...(teamMembers.length
            ? [
                {
                  custodianTeamMemberId: {
                    in: teamMembers.map((member) => member.id),
                  },
                },
              ]
            : []),
        ],
      },
      select: {
        id: true,
        from: true,
        to: true,
        bookingAssets: {
          where: { id: parsed.bookingAssetId },
          select: {
            id: true,
            assetId: true,
            quantity: true,
            sourceKitId: true,
            asset: {
              select: {
                type: true,
                maxBorrowDays: true,
                extensionBorrowDays: true,
              },
            },
          },
        },
      },
    });
    const bookingAsset = booking?.bookingAssets[0];
    if (!booking || !booking.to || !bookingAsset) {
      throw new Error("This loan is no longer available for extension.");
    }
    const sourceKit = bookingAsset.sourceKitId
      ? await db.kit.findFirst({
          where: {
            id: bookingAsset.sourceKitId,
            organizationId: auth.organizationId,
          },
          select: { maxBorrowDays: true, extensionBorrowDays: true },
        })
      : null;
    const extensionDays =
      sourceKit?.extensionBorrowDays ??
      sourceKit?.maxBorrowDays ??
      bookingAsset.asset.extensionBorrowDays ??
      bookingAsset.asset.maxBorrowDays ??
      45;
    const requestedTo = addCalendarDaysUtcEnd(booking.to, extensionDays);
    const extensionIsAvailable = await isIoioExtensionAvailable({
      organizationId: auth.organizationId,
      assetId: bookingAsset.assetId,
      assetType: bookingAsset.asset.type,
      quantity: bookingAsset.quantity,
      from: booking.to,
      to: requestedTo,
      excludeBookingId: booking.id,
    });
    if (!extensionIsAvailable) {
      throw new Error(
        "This item is no longer available for the requested extension."
      );
    }
    await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Booking" WHERE id = ${booking.id}
        AND "organizationId" = ${auth.organizationId} FOR UPDATE`;
      const existing = await tx.ioioWriteOperation.findFirst({
        where: {
          organizationId: auth.organizationId,
          userId,
          bookingId: booking.id,
          operationType: "IOIO_EXTENSION_REQUEST",
          status: "PENDING_APPROVAL",
        },
        select: { id: true },
      });
      if (existing)
        throw new Error(
          "You already have an extension request waiting for TA review."
        );
      const message = parsed.message?.trim();
      await tx.ioioWriteOperation.create({
        data: {
          operationType: "IOIO_EXTENSION_REQUEST",
          status: "PENDING_APPROVAL",
          idempotencyKey: randomUUID(),
          userId,
          organizationId: auth.organizationId,
          reportType: "IOIO_EXTENSION_REQUEST",
          description: message || "Extension request",
          assetId: bookingAsset.assetId,
          quantity: bookingAsset.quantity,
          bookingId: booking.id,
          bookingAssetId: bookingAsset.id,
          from: booking.to,
          to: requestedTo,
        },
      });
    });
    await sendLoanEmail({
      organizationId: auth.organizationId,
      userId,
      bookingId: booking.id,
      key: "extension_requested",
      dueDate: booking.to,
    });
    return data({ ok: true as const });
  } catch (cause) {
    const reason = makeShelfError(cause, { userId });
    return data(
      { ok: false as const, error: reason.message },
      { status: reason.status }
    );
  }
}

export default function IoioLoans() {
  const {
    loans,
    borrowRequests = [],
    pendingExtensions,
    pendingReturns,
    pendingProblemReports,
    preparationOperations,
    preparationRequests,
    cancelledPreparationHistory,
    returnZone,
    reportSubmitted,
  } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const isProblemReturn = (bookingAssetId: string) =>
    pendingReturns.some(
      (returnRequest) =>
        returnRequest.bookingAssetId === bookingAssetId &&
        returnRequest.reportType !== "RETURN_ITEM"
    ) ||
    pendingProblemReports.some(
      (report) => report.bookingAssetId === bookingAssetId
    );
  const { activeLoans, pendingLoanGroups, pastLoans } =
    splitStudentLoanSections(loans, pendingReturns);
  const location = useLocation();
  const returnSubmitted =
    new URLSearchParams(location.search).get("return") === "submitted";
  const view =
    new URLSearchParams(location.search).get("view") === "past"
      ? "past"
      : "current";
  const openPickupOperationId = new URLSearchParams(location.search).get(
    "pickup"
  );
  useEffect(() => {
    if (!openPickupOperationId) return;
    document
      .getElementById(`pickup-panel-${openPickupOperationId}`)
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [openPickupOperationId]);
  const [bookingSelection, setBookingSelection] = useState<{
    view: string;
    selectableIdKey: string;
    ids: string[];
  }>({ view: "current", selectableIdKey: "[]", ids: [] });
  const [returnReviewState, setReturnReviewState] = useState<{
    view: string;
    open: true;
  } | null>(null);
  const [cancelRequest, setCancelRequest] = useState<{
    id: string;
    title: string;
    isReadyForPickup: boolean;
  } | null>(null);
  const [cancelSubmitted, setCancelSubmitted] = useState(false);
  const [pickupValidationState, setPickupValidationState] =
    useState<StudentPickupValidationState>(null);
  const cancelFetcher = useFetcher<typeof action>();
  useEffect(() => {
    if (
      cancelFetcher.data?.ok &&
      "intent" in cancelFetcher.data &&
      cancelFetcher.data.intent === "preparation-cancelled"
    ) {
      setCancelRequest(null);
    }
  }, [cancelFetcher.data]);
  const preparationByBookingAssetId = new Map(
    preparationOperations
      .filter((operation) => operation.bookingAssetId)
      .map((operation) => [operation.bookingAssetId, operation])
  );
  const selectAllRef = useRef<HTMLInputElement>(null);
  const selectableAssets = activeLoans.flatMap((loan) =>
    loan.status === "ONGOING" || loan.status === "OVERDUE"
      ? loan.bookingAssets
          .filter(
            (item) =>
              item.outstandingQuantity > 0 &&
              !preparationByBookingAssetId.has(item.id) &&
              !isProblemReturn(item.id)
          )
          .map((item) => ({ loan, item }))
      : []
  );
  const selectableIds = selectableAssets.map(({ item }) => item.id);
  const selectableIdKey = JSON.stringify(selectableIds);
  const selectedBookingAssetIds =
    bookingSelection.view === view &&
    bookingSelection.selectableIdKey === selectableIdKey
      ? bookingSelection.ids
      : [];
  const setSelectedBookingAssetIds: Dispatch<SetStateAction<string[]>> = (
    update
  ) => {
    setBookingSelection((current) => {
      const selectedIds =
        current.view === view && current.selectableIdKey === selectableIdKey
          ? current.ids
          : [];
      return {
        view,
        selectableIdKey,
        ids: typeof update === "function" ? update(selectedIds) : update,
      };
    });
  };
  const returnReviewOpen = returnReviewState?.view === view;
  const setReturnReviewOpen = (open: boolean) =>
    setReturnReviewState(open ? { view, open: true } : null);
  const selectedAssets = selectableAssets.filter(({ item }) =>
    selectedBookingAssetIds.includes(item.id)
  );
  const allSelectableSelected =
    selectableIds.length > 0 &&
    selectableIds.every((id) => selectedBookingAssetIds.includes(id));
  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate =
        selectedAssets.length > 0 && !allSelectableSelected;
    }
  }, [selectedAssets.length, allSelectableSelected]);
  const toggleLoanAsset = (id: string) =>
    setSelectedBookingAssetIds((current) =>
      current.includes(id)
        ? current.filter((selectedId) => selectedId !== id)
        : [...current, id]
    );
  return (
    <div>
      <SectionHeading
        title="My loans"
        text="Only bookings assigned to your own Shelf account are shown here."
      />
      {returnSubmitted ? (
        <div
          role="status"
          className="mb-4 rounded-2xl border border-green-200 bg-green-50 p-4 text-sm font-semibold text-green-900"
        >
          Return submitted. A TA will check the item before it becomes available
          again.
        </div>
      ) : null}
      <nav
        aria-label="Loan history"
        className="mb-6 flex gap-2 border-b border-gray-200"
      >
        <Link
          to="/ioio/loans?view=current"
          className={`border-b-2 px-3 py-2 text-sm font-bold ${
            view === "current"
              ? "border-red-700 text-red-800"
              : "border-transparent text-gray-500 hover:text-gray-900"
          }`}
          aria-current={view === "current" ? "page" : undefined}
        >
          Current
        </Link>
        <Link
          to="/ioio/loans?view=past"
          className={`border-b-2 px-3 py-2 text-sm font-bold ${
            view === "past"
              ? "border-red-700 text-red-800"
              : "border-transparent text-gray-500 hover:text-gray-900"
          }`}
          aria-current={view === "past" ? "page" : undefined}
        >
          Past
        </Link>
      </nav>
      {reportSubmitted ? (
        <div
          className="mb-4 rounded-xl bg-green-100 p-4 text-sm font-medium text-green-800"
          role="status"
        >
          Problem reported. The TAs have been notified.
        </div>
      ) : null}
      {result && !result.ok ? (
        <p
          role="alert"
          className="mb-4 rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-800"
        >
          {result.error}
        </p>
      ) : null}
      {view === "current" && borrowRequests.length ? (
        <section
          aria-labelledby="borrow-requests-heading"
          className="mb-6 space-y-3"
        >
          <h2
            id="borrow-requests-heading"
            className="text-xl font-black text-gray-950"
          >
            Borrowing requests
          </h2>
          {borrowRequests.map((request) => (
            <article
              key={request.id}
              className="rounded-2xl border border-gray-200 bg-white p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="font-bold text-gray-950">
                    {formatStudentLabel(
                      formatBookedQuantityTitle(
                        request.quantity ?? 1,
                        request.title
                      )
                    )}
                  </h3>
                  <p
                    className={`mt-1 text-sm font-semibold ${
                      request.status === "REJECTED"
                        ? "text-red-800"
                        : "text-red-800"
                    }`}
                  >
                    {request.status === "REJECTED"
                      ? "Declined"
                      : "Pending approval"}
                  </p>
                  <p className="mt-1 text-sm text-gray-600">
                    Borrowing{" "}
                    {request.from
                      ? formatStudentDateOnly(request.from)
                      : "date unavailable"}
                    {" · "}Return by{" "}
                    {request.to
                      ? formatStudentDateOnly(request.to)
                      : "date unavailable"}
                  </p>
                  {request.status === "REJECTED" && request.reviewComment ? (
                    <p className="mt-2 text-sm text-gray-700">
                      {request.reviewComment}
                    </p>
                  ) : null}
                </div>
                {request.status === "PENDING_APPROVAL" ? (
                  <Form method="post">
                    <input
                      type="hidden"
                      name="intent"
                      value="cancel-borrow-request"
                    />
                    <input
                      type="hidden"
                      name="operationId"
                      value={request.id}
                    />
                    <button
                      type="submit"
                      className="rounded-lg border border-gray-300 px-3 py-2 text-sm font-semibold text-gray-700 hover:border-red-300 hover:text-red-800"
                    >
                      Cancel request
                    </button>
                  </Form>
                ) : null}
              </div>
            </article>
          ))}
        </section>
      ) : null}
      {view === "current" ? (
        <section aria-labelledby="active-loans-heading">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <h2
              id="active-loans-heading"
              className="text-xl font-black text-gray-950"
            >
              Active loans
            </h2>
            {selectableIds.length ? (
              <label className="inline-flex items-center gap-2 text-sm font-medium text-gray-700">
                <input
                  ref={selectAllRef}
                  type="checkbox"
                  checked={allSelectableSelected}
                  onChange={(event) =>
                    setSelectedBookingAssetIds(
                      event.target.checked ? selectableIds : []
                    )
                  }
                  className="size-4 rounded border-gray-300 accent-primary-700"
                />
                Select all
              </label>
            ) : null}
          </div>
          {selectedBookingAssetIds.length ? (
            <div className="mb-3 flex items-center gap-3 rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-sm">
              <span className="font-semibold text-gray-800">
                {selectedAssets.length} selected
              </span>
              <button
                type="button"
                className="font-semibold text-red-800 underline-offset-2 hover:underline"
                onClick={() => setReturnReviewOpen(true)}
              >
                Review returns
              </button>
              <button
                type="button"
                className="ml-auto text-gray-600 underline-offset-2 hover:underline"
                onClick={() => setSelectedBookingAssetIds([])}
              >
                Clear
              </button>
            </div>
          ) : null}
          {activeLoans.length ? (
            <div className="space-y-3">
              {activeLoans.map((loan) => (
                <article key={loan.id} className="space-y-2">
                  <ul className="space-y-2 text-sm text-gray-700">
                    {loan.bookingAssets.map((item) => {
                      const preparation = preparationByBookingAssetId.get(
                        item.id
                      );
                      const displayName = getIoioPhysicalUnitDisplayName({
                        logicalProductName: item.kitName ?? item.asset.title,
                        unitNumber: item.unitLabel,
                        ...(item.isKit || item.asset.type === "INDIVIDUAL"
                          ? { missingUnitLabel: "Unit number missing" }
                          : {}),
                      });
                      const returnBy = preparation?.to ?? loan.to;
                      return (
                        <li
                          key={`${loan.id}-${item.id}`}
                          className="rounded-xl border border-gray-200 bg-white p-3 shadow-sm"
                        >
                          <div className="flex flex-wrap items-center gap-3">
                            {selectableIds.includes(item.id) ? (
                              <input
                                type="checkbox"
                                aria-label={`Select ${formatStudentLabel(
                                  displayName
                                )} for return`}
                                checked={selectedBookingAssetIds.includes(
                                  item.id
                                )}
                                onChange={() => toggleLoanAsset(item.id)}
                                className="size-4 shrink-0 rounded border-gray-300 accent-primary-700"
                              />
                            ) : null}
                            <Link
                              to={`/ioio/browse/${item.asset.id}`}
                              aria-label={`View ${formatStudentLabel(
                                displayName
                              )}`}
                              className="size-14 shrink-0 overflow-hidden rounded-lg bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-700"
                            >
                              <AssetImage
                                asset={{
                                  id: item.asset.id,
                                  mainImage: item.asset.mainImage,
                                  thumbnailImage: item.asset.thumbnailImage,
                                  assetModel: item.asset.assetModel,
                                  kitImage: item.asset.kitImage,
                                }}
                                alt={`Image of ${formatStudentLabel(
                                  displayName
                                )}`}
                                useThumbnail={false}
                                className="size-full"
                              />
                            </Link>
                            <div className="min-w-0 flex-1">
                              <Link
                                to={`/ioio/browse/${item.asset.id}`}
                                className={`${
                                  item.isKit || item.asset.type === "INDIVIDUAL"
                                    ? "ioio-identifier "
                                    : ""
                                }font-semibold text-gray-950 hover:text-red-800 hover:underline`}
                              >
                                {formatStudentLabel(
                                  formatBookedQuantityTitle(
                                    item.borrowedQuantity,
                                    displayName
                                  )
                                )}
                              </Link>
                              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                                <span
                                  className={`rounded-full px-2 py-0.5 font-semibold ${
                                    preparation
                                      ? "bg-amber-100 text-amber-900"
                                      : loan.status === "OVERDUE"
                                      ? "bg-red-100 text-red-800"
                                      : "bg-blue-100 text-blue-800"
                                  }`}
                                >
                                  {preparation?.status === "READY_FOR_PICKUP"
                                    ? "Ready for pickup"
                                    : preparation?.status ===
                                      "PENDING_PREPARATION"
                                    ? "Preparing for pickup"
                                    : loan.status === "OVERDUE"
                                    ? "Overdue"
                                    : loan.status === "ONGOING"
                                    ? "Borrowed"
                                    : loan.status === "RESERVED" &&
                                      loan.description?.includes(
                                        "IOIO_BORROW_OPERATION:"
                                      )
                                    ? "Ready for pickup"
                                    : getLoanStatusLabel(loan.status)}
                                </span>
                                {preparation?.status === "READY_FOR_PICKUP" ? (
                                  <span className="font-semibold text-gray-800">
                                    Unit{" "}
                                    {formatStudentLabel(
                                      item.unitLabel ?? "number missing"
                                    )}
                                  </span>
                                ) : null}
                                {!preparation ? (
                                  <span className="text-gray-600">
                                    Return by{" "}
                                    {loan.to
                                      ? formatStudentDateOnly(loan.to)
                                      : "date not set"}
                                  </span>
                                ) : preparation.status ===
                                  "READY_FOR_PICKUP" ? (
                                  <span className="text-gray-600">
                                    Pickup:{" "}
                                    {preparation.pickupLocation ??
                                      "see details"}
                                  </span>
                                ) : null}
                                {preparation?.status === "READY_FOR_PICKUP" &&
                                preparation.reviewedAt ? (
                                  <span className="font-semibold text-gray-900">
                                    Pick up by{" "}
                                    {formatStudentDateOnly(
                                      getPreparationPickupDeadline(
                                        preparation.reviewedAt
                                      )
                                    )}
                                  </span>
                                ) : null}
                              </div>
                            </div>
                            {preparation?.status === "READY_FOR_PICKUP" ? (
                              <button
                                type="submit"
                                form={`pickup-form-${preparation.id}`}
                                disabled={
                                  item.asset.type === "INDIVIDUAL" &&
                                  !(
                                    pickupValidationState?.operationId ===
                                      preparation.id &&
                                    pickupValidationState.validation.valid
                                  )
                                }
                                className="inline-flex min-h-10 shrink-0 items-center justify-center rounded-lg bg-primary-600 px-3 py-2 text-xs font-bold text-white hover:bg-primary-700 focus:outline-none focus:ring-2 focus:ring-primary-700 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                Pick up item
                              </button>
                            ) : !preparation && item.outstandingQuantity > 0 ? (
                              <Link
                                to={`/ioio/return?bookingId=${encodeURIComponent(
                                  loan.id
                                )}&bookingAssetId=${encodeURIComponent(
                                  item.id
                                )}&assetId=${encodeURIComponent(
                                  item.asset.id
                                )}`}
                                className="shrink-0 rounded-lg bg-primary-600 px-3 py-2 text-xs font-bold text-white hover:bg-primary-700"
                              >
                                Return item
                              </Link>
                            ) : null}
                            {preparation ? (
                              <button
                                type="button"
                                className="shrink-0 rounded-lg border border-red-200 px-3 py-2 text-xs font-bold text-red-700 hover:bg-red-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-600"
                                onClick={() => {
                                  setCancelSubmitted(false);
                                  setCancelRequest({
                                    id: preparation.id,
                                    title: displayName,
                                    isReadyForPickup:
                                      preparation.status === "READY_FOR_PICKUP",
                                  });
                                }}
                              >
                                Cancel request
                              </button>
                            ) : null}
                          </div>
                          {preparation?.status === "READY_FOR_PICKUP" ? (
                            <section
                              id={`pickup-panel-${preparation.id}`}
                              aria-label={`Pick up ${formatStudentLabel(
                                displayName
                              )}`}
                              className="mt-4 border-t border-gray-100 pt-4"
                            >
                              <div className="hidden">
                                <div className="space-y-4">
                                  <div className="flex aspect-[4/3] max-h-52 items-center justify-center overflow-hidden rounded-xl bg-gray-50 p-2">
                                    <AssetImage
                                      asset={{
                                        id: item.asset.id,
                                        mainImage: item.asset.mainImage,
                                        thumbnailImage:
                                          item.asset.thumbnailImage,
                                        assetModel: item.asset.assetModel,
                                        kitImage: item.asset.kitImage,
                                      }}
                                      alt={`Image of ${formatStudentLabel(
                                        displayName
                                      )}`}
                                      useThumbnail={false}
                                      className="size-full"
                                    />
                                  </div>
                                  <div>
                                    <h3 className="text-lg font-black text-gray-950">
                                      {formatStudentLabel(
                                        item.kitName ?? item.asset.title
                                      )}
                                    </h3>
                                    <p className="mt-1 inline-flex rounded-lg bg-red-50 px-2.5 py-1 text-sm font-bold text-red-900">
                                      Assigned unit:{" "}
                                      <span
                                        className={
                                          item.isKit ||
                                          item.asset.type === "INDIVIDUAL"
                                            ? "ioio-identifier"
                                            : undefined
                                        }
                                      >
                                        {formatStudentLabel(displayName)}
                                      </span>
                                    </p>
                                  </div>
                                  <div className="grid gap-2 sm:grid-cols-2 md:grid-cols-1">
                                    <PickupInfoBlock
                                      icon={MapPin}
                                      label="Pickup location"
                                    >
                                      <span className="block font-semibold text-gray-950">
                                        {preparation.pickupRoomName
                                          ? formatStudentLabel(
                                              preparation.pickupRoomName
                                            )
                                          : formatStudentLabel(
                                              preparation.pickupLocation ??
                                                "Location not set"
                                            )}
                                      </span>
                                      {preparation.pickupRoomName &&
                                      preparation.pickupZoneName ? (
                                        <span className="block text-gray-700">
                                          {formatStudentLabel(
                                            preparation.pickupZoneName
                                          )}
                                        </span>
                                      ) : null}
                                    </PickupInfoBlock>
                                    <PickupInfoBlock
                                      icon={Clock3}
                                      label="Opening hours"
                                    >
                                      <span className="font-semibold text-gray-950">
                                        {preparation.pickupHours}
                                      </span>
                                      <OpeningHoursHelp />
                                    </PickupInfoBlock>
                                    <PickupInfoBlock
                                      icon={CalendarDays}
                                      label="Loan dates"
                                    >
                                      {preparation.from ? (
                                        <span className="block">
                                          Loan starts{" "}
                                          {formatStudentDateOnly(
                                            preparation.from
                                          )}
                                        </span>
                                      ) : null}
                                      <span className="block font-semibold text-gray-950">
                                        Return by{" "}
                                        {returnBy
                                          ? formatStudentDateOnly(returnBy)
                                          : "Date not set"}
                                      </span>
                                    </PickupInfoBlock>
                                  </div>
                                </div>
                                <div className="space-y-4">
                                  <div>
                                    <h3 className="text-base font-black text-gray-950">
                                      How to pick it up
                                    </h3>
                                    <ol className="mt-3 grid gap-2 sm:grid-cols-3 md:grid-cols-1 lg:grid-cols-3">
                                      {[
                                        "Go to the Pickup Zone.",
                                        `Find and verify ${formatStudentLabel(
                                          displayName
                                        )}.`,
                                        "Scan the assigned unit, then choose Pick up item.",
                                      ].map((step, index) => (
                                        <li
                                          key={step}
                                          className="flex items-start gap-2 rounded-lg bg-gray-50 p-2.5 text-xs leading-5 text-gray-700"
                                        >
                                          <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-red-100 text-[11px] font-black text-red-800">
                                            {index + 1}
                                          </span>
                                          <span>{step}</span>
                                        </li>
                                      ))}
                                    </ol>
                                  </div>
                                  <div className="rounded-xl border border-gray-200 bg-white p-3">
                                    <h3 className="font-bold text-gray-950">
                                      Verify your kit
                                    </h3>
                                  </div>
                                </div>
                              </div>
                              <StudentPickupForm
                                operationId={preparation.id}
                                formId={`pickup-form-${preparation.id}`}
                                needsUnitVerification={
                                  item.asset.type === "INDIVIDUAL"
                                }
                                validationState={pickupValidationState}
                                setValidationState={setPickupValidationState}
                              />
                              <div className="mt-4 border-t border-gray-200">
                                <PickupDisclosure
                                  icon={CheckCircle2}
                                  title="How pickup works"
                                >
                                  <ol className="space-y-2">
                                    {[
                                      "Go to the Pickup Zone shown above.",
                                      `Find the assigned unit ${formatStudentLabel(
                                        displayName
                                      )}.`,
                                      "Check the unit number on its label or scan its QR code.",
                                      "Enter or scan its unit number above.",
                                      "Choose Pick up item after the assigned unit is verified.",
                                    ].map((step, index) => (
                                      <li
                                        key={step}
                                        className="flex items-start gap-2"
                                      >
                                        <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-red-100 text-[11px] font-black text-red-800">
                                          {index + 1}
                                        </span>
                                        <span>{step}</span>
                                      </li>
                                    ))}
                                  </ol>
                                </PickupDisclosure>
                                <PickupDisclosure
                                  icon={Clock3}
                                  title="Opening hours & TA availability"
                                >
                                  <p className="font-semibold text-gray-950">
                                    {preparation.pickupHours}
                                  </p>
                                  <p className="mt-2">
                                    Most browsing, borrowing, pickups and
                                    returns should happen during IOIO Lab
                                    opening hours. TAs are normally available
                                    during these hours.
                                  </p>
                                  <p className="mt-2">
                                    If something is urgent, you can try to get
                                    help outside opening hours, but a TA may not
                                    be available.
                                  </p>
                                </PickupDisclosure>
                                <PickupDisclosure
                                  icon={CalendarDays}
                                  title="Pickup details"
                                >
                                  <dl className="grid gap-x-5 gap-y-2 sm:grid-cols-2">
                                    <div>
                                      <dt className="font-semibold text-gray-950">
                                        Pick up by
                                      </dt>
                                      <dd>
                                        {preparation.reviewedAt
                                          ? formatStudentDateOnly(
                                              getPreparationPickupDeadline(
                                                preparation.reviewedAt
                                              )
                                            )
                                          : "Date not set"}
                                      </dd>
                                    </div>
                                    {preparation.from ? (
                                      <div>
                                        <dt className="font-semibold text-gray-950">
                                          Loan starts
                                        </dt>
                                        <dd>
                                          {formatStudentDateOnly(
                                            preparation.from
                                          )}
                                        </dd>
                                      </div>
                                    ) : null}
                                    <div>
                                      <dt className="font-semibold text-gray-950">
                                        Return by
                                      </dt>
                                      <dd>
                                        {returnBy
                                          ? formatStudentDateOnly(returnBy)
                                          : "Date not set"}
                                      </dd>
                                    </div>
                                  </dl>
                                </PickupDisclosure>
                                <PickupDisclosure
                                  icon={CircleHelp}
                                  title="Need help?"
                                >
                                  <p>
                                    If the assigned unit is missing or its
                                    number does not match, ask a TA during
                                    opening hours. Do not confirm a different
                                    unit.
                                  </p>
                                  <p className="mt-2">
                                    After pickup, use the return instructions in
                                    My Loans and return the equipment by the
                                    date shown there.
                                  </p>
                                </PickupDisclosure>
                              </div>
                            </section>
                          ) : null}
                          {!preparation ? (
                            <details className="mt-2 border-t border-gray-100 pt-2">
                              <summary className="flex cursor-pointer list-none items-center gap-1 text-xs font-semibold text-gray-600">
                                <ChevronDown
                                  className="size-3"
                                  aria-hidden="true"
                                />
                                Expand details
                              </summary>
                              <div className="mt-3">
                                <dl className="grid gap-x-4 gap-y-2 text-sm text-gray-700 sm:grid-cols-2">
                                  <div>
                                    <dt className="font-medium">Borrowed</dt>
                                    <dd>{formatStudentDateOnly(loan.from)}</dd>
                                  </div>
                                  <div>
                                    <dt className="font-medium">
                                      Maximum borrowing period
                                    </dt>
                                    <dd>{item.maxBorrowDays ?? 45} days</dd>
                                  </div>
                                </dl>
                                {item.asset.returnHandling ===
                                  "RETURN_TO_RETURN_ZONE" && returnZone ? (
                                  <p className="mt-3 text-sm text-gray-700">
                                    <span className="font-medium">
                                      Return section:
                                    </span>{" "}
                                    {returnZone.label}
                                  </p>
                                ) : null}
                              </div>
                              <div className="mt-3 flex flex-wrap items-center gap-3">
                                {loan.to ? (
                                  <ExtensionRequest
                                    bookingId={loan.id}
                                    bookingAssetId={item.id}
                                    currentDue={loan.to}
                                    request={pendingExtensions.find(
                                      (request) =>
                                        request.bookingAssetId === item.id
                                    )}
                                    extensionDays={
                                      item.extensionBorrowDays ??
                                      item.maxBorrowDays ??
                                      45
                                    }
                                  />
                                ) : null}
                                <Link
                                  to={`/ioio/report?assetId=${encodeURIComponent(
                                    item.asset.id
                                  )}&bookingId=${encodeURIComponent(
                                    loan.id
                                  )}&bookingAssetId=${encodeURIComponent(
                                    item.id
                                  )}`}
                                  className="text-sm font-semibold text-red-800 underline-offset-4 hover:underline"
                                >
                                  Report an issue
                                </Link>
                              </div>
                            </details>
                          ) : null}
                          {item.returnedQuantity > 0 ? (
                            <p className="mt-2 text-xs font-medium uppercase tracking-wide text-red-800">
                              Partial return
                            </p>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                </article>
              ))}
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-gray-300 bg-white p-6 text-sm text-gray-600">
              No active loans.
            </div>
          )}
          <DialogPortal>
            <Dialog
              title="Review selected returns"
              open={returnReviewOpen}
              onClose={() => setReturnReviewOpen(false)}
              className="w-full max-w-xl"
            >
              <div className="space-y-3 p-6">
                <p className="text-sm text-gray-700">
                  Each item opens its own return confirmation and destination
                  steps. Nothing is marked returned until you confirm it there.
                </p>
                {selectedAssets.map(({ loan, item }) => {
                  const name = getIoioPhysicalUnitDisplayName({
                    logicalProductName: item.kitName ?? item.asset.title,
                    unitNumber: item.unitLabel,
                    ...(item.isKit || item.asset.type === "INDIVIDUAL"
                      ? { missingUnitLabel: "Unit number missing" }
                      : {}),
                  });
                  return (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-3 rounded-lg border border-gray-200 p-3"
                    >
                      <span className="min-w-0 truncate text-sm font-semibold text-gray-900">
                        {formatStudentLabel(name)}
                      </span>
                      <Link
                        to={`/ioio/return?bookingId=${encodeURIComponent(
                          loan.id
                        )}&bookingAssetId=${encodeURIComponent(
                          item.id
                        )}&assetId=${encodeURIComponent(item.asset.id)}`}
                        className="shrink-0 rounded-lg bg-primary-600 px-3 py-2 text-sm font-semibold text-white hover:bg-primary-700"
                      >
                        Continue return
                      </Link>
                    </div>
                  );
                })}
              </div>
            </Dialog>
          </DialogPortal>
          {preparationRequests.length ? (
            <section
              className="mt-6 space-y-3"
              aria-labelledby="preparation-requests-heading"
            >
              <div>
                <h2
                  id="preparation-requests-heading"
                  className="text-xl font-black text-gray-950"
                >
                  Preparation requested
                </h2>
                <p className="mt-1 text-sm text-gray-600">
                  Your requested units are reserved while a TA prepares them.
                </p>
              </div>
              {preparationRequests.map((request) => (
                <article
                  key={request.id}
                  className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm"
                >
                  <div className="flex items-start gap-3">
                    {request.asset ? (
                      <Link
                        to={`/ioio/browse/${request.asset.id}`}
                        aria-label={`View ${formatStudentLabel(request.title)}`}
                        className="size-16 shrink-0 overflow-hidden rounded-xl bg-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-700"
                      >
                        <AssetImage
                          asset={request.asset}
                          alt={`Image of ${formatStudentLabel(request.title)}`}
                          useThumbnail={false}
                          className="size-full"
                        />
                      </Link>
                    ) : null}
                    <div className="min-w-0 flex-1">
                      <h3 className="font-bold text-gray-950">
                        {request.asset ? (
                          <Link
                            to={`/ioio/browse/${request.asset.id}`}
                            className="hover:text-red-800 hover:underline"
                          >
                            {request.title}
                          </Link>
                        ) : (
                          request.title
                        )}
                      </h3>
                      <p className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-amber-800">
                        Preparation requested
                        <PreparationRequestHelp
                          pickupHours={request.pickupHours}
                        />
                      </p>
                      <p className="text-sm text-gray-700">
                        {request.quantity}{" "}
                        {request.quantity === 1 ? "item" : "items"} · Requested{" "}
                        {formatStudentDateOnly(request.createdAt)}
                      </p>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                    <p className="text-sm text-gray-600">
                      We&apos;ll notify you when it&apos;s ready.
                    </p>
                    <button
                      type="button"
                      className="rounded-md border border-red-200 px-3 py-1.5 text-sm font-semibold text-red-700 hover:bg-red-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-600"
                      onClick={() => {
                        setCancelSubmitted(false);
                        setCancelRequest({
                          id: request.id,
                          title: request.title,
                          isReadyForPickup: false,
                        });
                      }}
                    >
                      Cancel request
                    </button>
                  </div>
                </article>
              ))}
            </section>
          ) : null}
          <DialogPortal>
            <Dialog
              title="Cancel preparation request?"
              open={Boolean(cancelRequest)}
              onClose={() => {
                if (cancelFetcher.state === "idle") setCancelRequest(null);
              }}
              className="md:max-w-md"
            >
              {cancelRequest ? (
                <cancelFetcher.Form
                  method="post"
                  className="space-y-4 p-6"
                  onSubmit={() => setCancelSubmitted(true)}
                >
                  <input
                    type="hidden"
                    name="intent"
                    value="cancel-preparation-request"
                  />
                  <input
                    type="hidden"
                    name="operationId"
                    value={cancelRequest.id}
                  />
                  <p className="text-sm text-gray-700">
                    {cancelRequest.isReadyForPickup ? (
                      <>
                        <span className="block font-semibold text-gray-900">
                          {cancelRequest.title} has already been prepared for
                          you.
                        </span>
                        <span className="mt-2 block">
                          A TA will need to return it to inventory.
                        </span>
                      </>
                    ) : (
                      <>
                        {cancelRequest.title} will no longer be prepared for
                        you. Its reservation will be released.
                      </>
                    )}
                  </p>
                  {cancelSubmitted &&
                  cancelFetcher.data &&
                  !cancelFetcher.data.ok ? (
                    <p
                      role="alert"
                      className="text-sm font-medium text-red-700"
                    >
                      {cancelFetcher.data.error}
                    </p>
                  ) : null}
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      className="rounded-md border border-gray-300 px-3 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                      disabled={cancelFetcher.state !== "idle"}
                      onClick={() => setCancelRequest(null)}
                    >
                      Keep request
                    </button>
                    <button
                      type="submit"
                      className="rounded-md bg-red-700 px-3 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50"
                      disabled={cancelFetcher.state !== "idle"}
                    >
                      {cancelFetcher.state === "idle"
                        ? "Cancel request"
                        : "Cancelling…"}
                    </button>
                  </div>
                </cancelFetcher.Form>
              ) : null}
            </Dialog>
          </DialogPortal>
          {pendingLoanGroups.length ? (
            <section
              className="mt-8 space-y-3"
              aria-labelledby="pending-returns-heading"
            >
              <div>
                <h2
                  id="pending-returns-heading"
                  className="text-xl font-black text-gray-950"
                >
                  Pending returns
                </h2>
                <p className="mt-1 text-sm text-gray-600">
                  A TA will check these items before they become available
                  again.
                </p>
              </div>
              {pendingLoanGroups.map((loan) =>
                loan.bookingAssets.map((item) => {
                  const displayName = getIoioPhysicalUnitDisplayName({
                    logicalProductName: item.kitName ?? item.asset.title,
                    unitNumber: item.unitLabel,
                    ...(item.isKit || item.asset.type === "INDIVIDUAL"
                      ? { missingUnitLabel: "Unit number missing" }
                      : {}),
                  });
                  return (
                    <article
                      key={`${loan.id}-${item.id}`}
                      className="rounded-2xl border border-blue-200 bg-blue-50 p-4"
                    >
                      <div className="flex gap-3">
                        <Link
                          to={`/ioio/browse/${item.asset.id}`}
                          aria-label={`View ${formatStudentLabel(displayName)}`}
                          className="size-16 shrink-0 overflow-hidden rounded-xl bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-700"
                        >
                          <AssetImage
                            asset={{
                              id: item.asset.id,
                              mainImage: item.asset.mainImage,
                              thumbnailImage: item.asset.thumbnailImage,
                              assetModel: item.asset.assetModel,
                              kitImage: item.asset.kitImage,
                            }}
                            alt={`Image of ${formatStudentLabel(displayName)}`}
                            useThumbnail={false}
                            className="size-full"
                          />
                        </Link>
                        <div>
                          <p className="font-bold text-gray-950">
                            <Link
                              to={`/ioio/browse/${item.asset.id}`}
                              className="hover:text-red-800 hover:underline"
                            >
                              <span
                                className={
                                  item.isKit || item.asset.type === "INDIVIDUAL"
                                    ? "ioio-identifier"
                                    : undefined
                                }
                              >
                                {formatStudentLabel(
                                  formatBookedQuantityTitle(
                                    item.borrowedQuantity,
                                    displayName
                                  )
                                )}
                              </span>
                            </Link>
                          </p>
                          {isProblemReturn(item.id) ? (
                            <p className="mt-1 text-sm font-semibold text-blue-900">
                              Returned · Issue reported · Awaiting TA review
                            </p>
                          ) : (
                            <p className="mt-1 text-sm font-semibold text-blue-900">
                              Returned · Awaiting TA check
                            </p>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })
              )}
            </section>
          ) : null}
        </section>
      ) : (
        <PastLoansSection
          loans={pastLoans}
          cancelledPreparations={cancelledPreparationHistory}
        />
      )}
    </div>
  );
}

type PickupValidation = Awaited<
  ReturnType<typeof validateStudentPreparationPickup>
>;

type StudentPickupValidationState = {
  operationId: string;
  validation: PickupValidation;
} | null;

type PickupValidatedActionData = {
  ok: true;
  intent: "pickup-validated";
  inputValue: string;
  validation: PickupValidation;
};

function hasSuccessfulActionIntent<Intent extends string>(
  value: unknown,
  intent: Intent
): value is { ok: true; intent: Intent } {
  return (
    typeof value === "object" &&
    value !== null &&
    "ok" in value &&
    value.ok === true &&
    "intent" in value &&
    value.intent === intent
  );
}

function isPickupValidation(value: unknown): value is PickupValidation {
  return (
    typeof value === "object" &&
    value !== null &&
    "valid" in value &&
    typeof value.valid === "boolean" &&
    "status" in value &&
    (value.status === "valid" ||
      value.status === "wrong-unit" ||
      value.status === "wrong-item" ||
      value.status === "unresolved" ||
      value.status === "unavailable") &&
    "assignedUnitLabel" in value &&
    typeof value.assignedUnitLabel === "string" &&
    (!("scannedUnitLabel" in value) ||
      typeof value.scannedUnitLabel === "string" ||
      value.scannedUnitLabel === undefined) &&
    (!("error" in value) ||
      typeof value.error === "string" ||
      value.error === undefined)
  );
}

function isPickupValidatedActionData(
  value: unknown
): value is PickupValidatedActionData {
  return (
    hasSuccessfulActionIntent(value, "pickup-validated") &&
    "inputValue" in value &&
    typeof value.inputValue === "string" &&
    "validation" in value &&
    isPickupValidation(value.validation)
  );
}

export function StudentPickupForm({
  operationId,
  formId,
  needsUnitVerification,
  validationState,
  setValidationState,
}: {
  operationId: string;
  formId: string;
  needsUnitVerification: boolean;
  validationState: StudentPickupValidationState;
  setValidationState: Dispatch<SetStateAction<StudentPickupValidationState>>;
}) {
  const fetcher = useFetcher<typeof action>();
  const validationFetcher = useFetcher<typeof action>();
  const submitValidation = validationFetcher.submit;
  const resetValidation = validationFetcher.reset;
  const revalidator = useRevalidator();
  const [verificationValue, setVerificationValue] = useState("");
  const [scanOpen, setScanOpen] = useState(false);
  const [scanPaused, setScanPaused] = useState(false);
  const lastValidatedTokenRef = useRef<string | null>(null);
  const inFlightTokenRef = useRef<string | null>(null);
  const queuedTokenRef = useRef<string | null>(null);
  const pickupSubmittedRef = useRef(false);
  const pickupRefreshTriggeredRef = useRef(false);
  const validation =
    validationState?.operationId === operationId
      ? validationState.validation
      : null;
  const errorMessage =
    fetcher.data && !fetcher.data.ok ? fetcher.data.error : null;
  const validationError =
    validationFetcher.data &&
    !validationFetcher.data.ok &&
    lastValidatedTokenRef.current === normalizeQrScanValue(verificationValue)
      ? validationFetcher.data.error
      : null;

  const validateToken = useCallback(
    (rawValue: string) => {
      const token = normalizeQrScanValue(rawValue);
      if (
        !needsUnitVerification ||
        token.length < 3 ||
        lastValidatedTokenRef.current === token
      ) {
        return;
      }
      if (inFlightTokenRef.current) {
        if (inFlightTokenRef.current !== token) {
          queuedTokenRef.current = token;
        }
        return;
      }

      // Lock synchronously before submitting: camera decoders can invoke the
      // callback many times before React has rendered the paused state.
      inFlightTokenRef.current = token;
      lastValidatedTokenRef.current = token;
      setVerificationValue(token);
      setValidationState((current) =>
        current?.operationId === operationId ? null : current
      );
      resetValidation();
      const formData = new FormData();
      formData.set("intent", "validate-pickup");
      formData.set("operationId", operationId);
      formData.set("verificationValue", token);
      void submitValidation(formData, { method: "post" });
    },
    [
      needsUnitVerification,
      operationId,
      resetValidation,
      setValidationState,
      submitValidation,
    ]
  );

  useEffect(() => {
    if (!needsUnitVerification || !verificationValue.trim()) return;
    const timeoutId = window.setTimeout(() => {
      validateToken(verificationValue);
    }, 320);
    return () => window.clearTimeout(timeoutId);
  }, [needsUnitVerification, validateToken, verificationValue]);

  useEffect(() => {
    const response = validationFetcher.data;
    if (validationFetcher.state === "idle" && inFlightTokenRef.current) {
      inFlightTokenRef.current = null;
    }
    if (!response) return;

    const pickupValidationResponse = isPickupValidatedActionData(response)
      ? response
      : null;
    if (pickupValidationResponse?.inputValue === verificationValue) {
      setValidationState({
        operationId,
        validation: pickupValidationResponse.validation,
      });
    } else if (!response.ok) {
      setValidationState((current) =>
        current?.operationId === operationId ? null : current
      );
    }

    const responseToken = pickupValidationResponse
      ? normalizeQrScanValue(pickupValidationResponse.inputValue)
      : lastValidatedTokenRef.current;
    if (
      responseToken &&
      inFlightTokenRef.current === responseToken &&
      validationFetcher.state !== "idle"
    ) {
      inFlightTokenRef.current = null;
    }

    if (!scanOpen) return;
    if (pickupValidationResponse?.validation.valid) {
      queuedTokenRef.current = null;
      setScanPaused(true);
      setScanOpen(false);
    } else {
      // Keep the camera available after a wrong scan. The same token remains
      // deduped, while a different code can be validated immediately.
      setScanPaused(false);
      const queuedToken = queuedTokenRef.current;
      queuedTokenRef.current = null;
      if (queuedToken) validateToken(queuedToken);
    }
  }, [
    validationFetcher.data,
    validationFetcher.state,
    verificationValue,
    scanOpen,
    operationId,
    setValidationState,
    validateToken,
  ]);

  useEffect(() => {
    if (hasSuccessfulActionIntent(fetcher.data, "pickup-confirmed")) {
      pickupSubmittedRef.current = true;
      if (!pickupRefreshTriggeredRef.current) {
        pickupRefreshTriggeredRef.current = true;
        void revalidator.revalidate();
      }
    } else if (fetcher.state === "idle" && fetcher.data && !fetcher.data.ok) {
      pickupSubmittedRef.current = false;
      pickupRefreshTriggeredRef.current = false;
    }
  }, [fetcher.data, fetcher.state, revalidator]);

  const handlePickupSubmit = (event: FormEvent<HTMLFormElement>) => {
    if (pickupSubmittedRef.current) {
      event.preventDefault();
      return;
    }
    pickupSubmittedRef.current = true;
  };

  const visibleValidationValue = validation?.valid
    ? validation.assignedUnitLabel
    : validation?.scannedUnitLabel ?? normalizeQrScanValue(verificationValue);

  return (
    <fetcher.Form
      id={formId}
      method="post"
      className="mt-3 space-y-2"
      onSubmitCapture={handlePickupSubmit}
    >
      <input type="hidden" name="intent" value="confirm-pickup" />
      <input type="hidden" name="operationId" value={operationId} />
      <input type="hidden" name="verificationValue" value={verificationValue} />
      {needsUnitVerification ? (
        <>
          <label className="block text-xs font-semibold text-gray-800">
            Scan the assigned item's QR code or enter its unit number
            <input
              value={visibleValidationValue}
              onChange={(event) => {
                lastValidatedTokenRef.current = null;
                setValidationState((current) =>
                  current?.operationId === operationId ? null : current
                );
                resetValidation();
                setVerificationValue(event.target.value);
              }}
              autoComplete="off"
              placeholder="Scan QR or enter #001"
              className={`mt-1 min-h-10 w-full rounded-lg border bg-white px-3 text-sm font-normal ${
                validation?.valid
                  ? "border-green-500 bg-green-50 text-green-950"
                  : validation?.status === "wrong-item" ||
                    validation?.status === "wrong-unit"
                  ? "border-red-400 bg-red-50 text-red-950"
                  : "border-gray-300"
              }`}
            />
          </label>
          {validation?.valid ? (
            <div
              role="status"
              className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-900"
            >
              <p className="font-bold">✓ Correct item</p>
              <p>{validation.assignedUnitLabel}</p>
            </div>
          ) : validation?.status === "wrong-unit" ||
            validation?.status === "wrong-item" ? (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900"
            >
              <p className="font-bold">✕ Wrong item</p>
              <p>Expected {validation.assignedUnitLabel}</p>
            </div>
          ) : null}
          {validationError ? (
            <p role="alert" className="text-xs font-semibold text-red-800">
              {validationError}
            </p>
          ) : null}
          {!validation?.valid ? (
            <button
              type="button"
              onClick={() => {
                setScanOpen((open) => !open);
                setScanPaused(false);
              }}
              className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-bold text-gray-700 hover:border-red-300 hover:text-red-800"
            >
              {scanOpen ? "Close scanner" : "Scan QR"}
            </button>
          ) : null}
          {scanOpen ? (
            <div className="mx-auto aspect-video w-full max-w-2xl overflow-hidden rounded-lg border border-gray-200 bg-slate-900">
              <CodeScanner
                className="!h-full !min-h-0 w-full"
                overlayPosition="centered"
                forceMode="camera"
                allowNonShelfCodes
                hideBackButtonText
                paused={scanPaused}
                setPaused={setScanPaused}
                onCodeDetectionSuccess={({ value }) => {
                  validateToken(value);
                  setScanPaused(true);
                }}
              />
            </div>
          ) : null}
        </>
      ) : null}
      {errorMessage ? (
        <p role="alert" className="text-xs font-semibold text-red-800">
          {errorMessage}
        </p>
      ) : null}
    </fetcher.Form>
  );
}

function PastLoansSection({
  loans,
  cancelledPreparations,
}: {
  loans: Awaited<ReturnType<typeof getMyStudentLoans>>;
  cancelledPreparations: Array<{
    id: string;
    title: string;
    cancelledAt: Date;
    status: string;
    statusLabel: string;
    message: string | null;
    pickupLocation: string | null;
    asset: AssetForThumbnail | null;
  }>;
}) {
  return (
    <section aria-labelledby="past-loans-heading">
      <h2
        id="past-loans-heading"
        className="mb-3 text-xl font-black text-gray-950"
      >
        Past loans
      </h2>
      {loans.length ? (
        <div className="space-y-3">
          {loans.map((loan) => (
            <article
              key={loan.id}
              className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <h3 className="font-semibold text-gray-950">
                  {getStudentLoanHeading(loan)}
                </h3>
                <span className="rounded-full bg-gray-100 px-2.5 py-1 text-xs font-semibold text-gray-700">
                  {loan.status === "COMPLETE" ? "Returned" : "Completed"}
                </span>
              </div>
              <dl className="mt-3 grid gap-x-4 gap-y-1 text-sm text-gray-700 sm:grid-cols-3">
                <div>
                  <dt className="font-medium">Borrowed</dt>
                  <dd>{formatStudentDateOnly(loan.from)}</dd>
                </div>
                <div>
                  <dt className="font-medium">Returned</dt>
                  <dd>
                    {getLoanReturnedAt(loan)
                      ? formatStudentDateOnly(getLoanReturnedAt(loan)!)
                      : "Not recorded"}
                  </dd>
                </div>
                <div>
                  <dt className="font-medium">Status</dt>
                  <dd>
                    {loan.status === "COMPLETE" ? "Returned" : "Completed"}
                  </dd>
                </div>
              </dl>
              <ul className="mt-3 space-y-2 text-sm text-gray-700">
                {loan.bookingAssets.map((item) => {
                  const displayName = getIoioPhysicalUnitDisplayName({
                    logicalProductName: item.kitName ?? item.asset.title,
                    unitNumber: item.unitLabel,
                    ...(item.isKit || item.asset.type === "INDIVIDUAL"
                      ? { missingUnitLabel: "Unit number missing" }
                      : {}),
                  });
                  return (
                    <li
                      key={`${loan.id}-${item.id}`}
                      className="flex items-center gap-3 rounded-xl border border-gray-200 bg-gray-50 p-3"
                    >
                      <Link
                        to={`/ioio/browse/${item.asset.id}`}
                        aria-label={`View ${formatStudentLabel(displayName)}`}
                        className="size-16 shrink-0 overflow-hidden rounded-xl bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-700"
                      >
                        <AssetImage
                          asset={{
                            id: item.asset.id,
                            mainImage: item.asset.mainImage,
                            thumbnailImage: item.asset.thumbnailImage,
                            assetModel: item.asset.assetModel,
                            kitImage: item.asset.kitImage,
                          }}
                          alt={`Image of ${formatStudentLabel(displayName)}`}
                          useThumbnail={false}
                          className="size-full"
                        />
                      </Link>
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-gray-950">
                          <Link
                            to={`/ioio/browse/${item.asset.id}`}
                            className="hover:text-red-800 hover:underline"
                          >
                            <span
                              className={
                                item.isKit || item.asset.type === "INDIVIDUAL"
                                  ? "ioio-identifier"
                                  : undefined
                              }
                            >
                              {formatStudentLabel(
                                formatBookedQuantityTitle(
                                  item.borrowedQuantity,
                                  displayName
                                )
                              )}
                            </span>
                          </Link>
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </article>
          ))}
        </div>
      ) : cancelledPreparations.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-gray-300 bg-white p-6 text-sm text-gray-600">
          No past loans yet.
        </div>
      ) : null}
      {cancelledPreparations.length ? (
        <div
          className="mt-4 space-y-2"
          aria-label="Preparation request history"
        >
          {cancelledPreparations.map((request) => (
            <article
              key={request.id}
              className="flex items-center gap-3 rounded-xl border border-gray-200 bg-white p-3"
            >
              {request.asset ? (
                <Link
                  to={`/ioio/browse/${request.asset.id}`}
                  aria-label={`View ${formatStudentLabel(request.title)}`}
                  className="size-12 shrink-0 overflow-hidden rounded-lg bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-700"
                >
                  <AssetImage
                    asset={request.asset}
                    alt={`Image of ${formatStudentLabel(request.title)}`}
                    useThumbnail={false}
                    className="size-full"
                  />
                </Link>
              ) : null}
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-gray-950">
                  {request.asset ? (
                    <Link
                      to={`/ioio/browse/${request.asset.id}`}
                      className="hover:text-red-800 hover:underline"
                    >
                      {formatStudentLabel(request.title)}
                    </Link>
                  ) : (
                    formatStudentLabel(request.title)
                  )}
                </p>
                {request.pickupLocation ? (
                  <p className="text-xs text-gray-600">
                    {formatStudentLabel(request.pickupLocation)}
                  </p>
                ) : null}
                <p className="text-xs text-gray-500">
                  {request.statusLabel} ·{" "}
                  {formatStudentDateOnly(request.cancelledAt)}
                </p>
                {request.status === "DECLINED" && request.message ? (
                  <p className="mt-1 text-sm text-gray-700">
                    {request.message}
                  </p>
                ) : null}
              </div>
              <span className="rounded-full bg-gray-100 px-2.5 py-1 text-xs font-semibold text-gray-700">
                {request.statusLabel}
              </span>
            </article>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function getStudentLoanHeading(
  loan: Awaited<ReturnType<typeof getMyStudentLoans>>[number]
) {
  const names = Array.from(
    new Set(
      loan.bookingAssets.map((item) =>
        formatStudentLabel(
          getIoioPhysicalUnitDisplayName({
            logicalProductName: item.kitName ?? item.asset.title,
            unitNumber: item.unitLabel,
            ...(item.isKit || item.asset.type === "INDIVIDUAL"
              ? { missingUnitLabel: "Unit number missing" }
              : {}),
          })
        )
      )
    )
  );
  if (names.length === 1) return names[0];
  if (names.length > 1) return `${names[0]} + ${names.length - 1} more`;
  return formatStudentLabel(loan.name);
}

function PickupDisclosure({
  icon: Icon,
  title,
  children,
}: {
  icon: typeof CircleHelp;
  title: string;
  children: ReactNode;
}) {
  return (
    <details className="group border-b border-gray-200 last:border-b-0">
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2.5 py-2 text-sm font-semibold text-gray-800 marker:hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-700 [&::-webkit-details-marker]:hidden">
        <Icon className="size-4 shrink-0 text-gray-500" aria-hidden="true" />
        <span className="min-w-0 flex-1">{title}</span>
        <ChevronDown
          className="size-4 shrink-0 text-gray-500 transition-transform group-open:rotate-180"
          aria-hidden="true"
        />
      </summary>
      <div className="pb-3 pl-6 text-sm leading-5 text-gray-700">
        {children}
      </div>
    </details>
  );
}

function getLoanReturnedAt(
  loan: Awaited<ReturnType<typeof getMyStudentLoans>>[number]
) {
  return (
    loan.bookingAssets
      .map((item) => item.returnedAt)
      .filter((date): date is Date => Boolean(date))
      .sort(
        (left, right) => new Date(right).getTime() - new Date(left).getTime()
      )[0] ?? null
  );
}

function ExtensionRequest({
  bookingId,
  bookingAssetId,
  currentDue,
  request,
  extensionDays,
}: {
  bookingId: string;
  bookingAssetId: string;
  currentDue: Date | string;
  request?: {
    status: string;
    to: Date | null;
    reviewComment: string | null;
    reviewer: {
      displayName: string | null;
      firstName: string | null;
      lastName: string | null;
      email: string;
    } | null;
  };
  extensionDays: number;
}) {
  const fetcher = useFetcher<typeof action>();
  const [open, setOpen] = useState(false);
  const due = new Date(currentDue);
  const hasDueDate = !Number.isNaN(due.getTime());
  const requestedDue = hasDueDate
    ? addCalendarDaysUtcEnd(due, extensionDays)
    : null;
  const reviewerName = request?.reviewer
    ? request.reviewer.displayName ||
      [request.reviewer.firstName, request.reviewer.lastName]
        .filter(Boolean)
        .join(" ") ||
      "TA"
    : null;
  useEffect(() => {
    if (fetcher.data?.ok) setOpen(false);
  }, [fetcher.data]);
  if (request?.status === "PENDING_APPROVAL") {
    return (
      <p className="text-sm font-medium text-blue-800">
        Extension request waiting for a TA
      </p>
    );
  }
  if (!requestedDue) {
    return null;
  }
  return (
    <>
      {request?.status === "APPROVED" ? (
        <p className="text-xs font-medium text-green-800">
          Extension approved
          {request.to ? ` · ${formatStudentDateOnly(request.to)}` : ""}
        </p>
      ) : request?.status === "REJECTED" ? (
        <p className="text-xs font-medium text-amber-800">
          Extension declined
          {reviewerName ? ` · Reviewed by ${reviewerName}` : ""}
        </p>
      ) : null}
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-sm font-semibold text-red-800 underline-offset-2 hover:underline"
      >
        Request extension
      </button>
      <DialogPortal>
        <Dialog
          title="Request extension"
          open={open}
          onClose={() => setOpen(false)}
          className="w-full max-w-lg"
        >
          <fetcher.Form method="post" className="space-y-4 p-6">
            <input type="hidden" name="intent" value="request-extension" />
            <input type="hidden" name="bookingId" value={bookingId} />
            <input type="hidden" name="bookingAssetId" value={bookingAssetId} />
            {request?.status === "REJECTED" &&
            (request.reviewComment || request.reviewer?.email) ? (
              <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
                {request.reviewComment ? <p>{request.reviewComment}</p> : null}
                {request.reviewer?.email ? (
                  <a
                    className="mt-1 inline-block font-semibold underline"
                    href={`mailto:${request.reviewer.email}`}
                  >
                    Contact a TA
                  </a>
                ) : null}
              </div>
            ) : null}
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="font-medium text-gray-600">
                  Current return date
                </dt>
                <dd className="font-semibold text-gray-950">
                  {formatStudentDateOnly(currentDue)}
                </dd>
              </div>
              <div>
                <dt className="font-medium text-gray-600">New return date</dt>
                <dd className="font-semibold text-gray-950">
                  {formatStudentDateOnly(requestedDue)}
                </dd>
              </div>
            </dl>
            <p className="text-sm text-gray-600">
              This {extensionDays}-day extension requires TA approval.
            </p>
            <label className="block text-sm font-semibold text-gray-800">
              Message to a TA <span className="font-normal">(optional)</span>
              <textarea
                name="message"
                rows={3}
                maxLength={1000}
                className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-normal text-gray-950"
                placeholder="Add context for a TA"
              />
            </label>
            {fetcher.data && !fetcher.data.ok ? (
              <p role="alert" className="text-sm font-semibold text-red-800">
                {fetcher.data.error}
              </p>
            ) : null}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={fetcher.state !== "idle"}
                className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50"
              >
                {fetcher.state === "submitting"
                  ? "Requesting…"
                  : "Request extension"}
              </button>
            </div>
          </fetcher.Form>
        </Dialog>
      </DialogPortal>
    </>
  );
}

function PreparationRequestHelp({ pickupHours }: { pickupHours: string }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="About preparation and pickup"
          className="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-gray-500 hover:bg-amber-50 hover:text-amber-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-700"
        >
          <CircleHelp className="size-4" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverPortal>
        <PopoverContent
          side="bottom"
          align="start"
          sideOffset={8}
          collisionPadding={12}
          className="z-50 w-[calc(100vw-2rem)] max-w-sm rounded-lg border border-gray-200 bg-white p-4 text-left text-sm shadow-lg outline-none"
        >
          <h3 className="font-semibold text-gray-900">Preparation requested</h3>
          <div className="mt-2 space-y-2 text-gray-700">
            <p>A TA will prepare this equipment for you.</p>
            <p>
              You&apos;ll receive a notification when it is ready, and My Loans
              will show where to collect it.
            </p>
            <p>
              Preparation and pickup follow the current IOIO Lab opening hours:
              <br />
              <span className="font-medium text-gray-900">{pickupHours}</span>
            </p>
            <p className="text-xs text-gray-500">
              A TA may not be available outside these hours.
            </p>
          </div>
        </PopoverContent>
      </PopoverPortal>
    </Popover>
  );
}

function PickupInfoBlock({
  icon: Icon,
  label,
  children,
}: {
  icon: typeof MapPin;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white px-3 py-2.5">
      <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-gray-500">
        <Icon className="size-3.5 text-gray-600" aria-hidden="true" />
        {label}
      </p>
      <div className="mt-1 text-sm leading-5 text-gray-800">{children}</div>
    </div>
  );
}

function OpeningHoursHelp() {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="Why opening hours?"
          className="ml-1 inline-flex size-6 shrink-0 items-center justify-center rounded-full text-gray-500 hover:bg-gray-100 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-700"
        >
          <CircleHelp className="size-4" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverPortal>
        <PopoverContent
          side="bottom"
          align="start"
          sideOffset={8}
          collisionPadding={12}
          className="z-50 w-[calc(100vw-2rem)] max-w-sm rounded-xl border border-gray-200 bg-white p-4 text-sm text-gray-700 shadow-lg outline-none"
        >
          <h3 className="font-semibold text-gray-950">Why opening hours?</h3>
          <p className="mt-2 leading-5">{IOIO_OPENING_HOURS_GUIDANCE}</p>
        </PopoverContent>
      </PopoverPortal>
    </Popover>
  );
}
