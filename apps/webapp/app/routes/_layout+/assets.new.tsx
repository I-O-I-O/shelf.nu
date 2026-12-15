import type { CustomField } from "@prisma/client";
import { AssetType, TagUseFor } from "@prisma/client";
import { useAtomValue } from "jotai";
import type { LoaderFunctionArgs, MetaFunction } from "react-router";
import {
  data,
  redirect,
  redirectDocument,
  useLoaderData,
  useRouteLoaderData,
} from "react-router";
import { dynamicTitleAtom } from "~/atoms/dynamic-title-atom";
import {
  IoioAssetCreateForm,
  NewAssetBulkFormSchema,
  NewAssetFormSchema,
} from "~/components/assets/ioio-asset-create-form";
import { IoioAssetCreationQueue } from "~/components/assets/ioio-asset-creation-queue";
import Header from "~/components/layout/header";
import { useSearchParams } from "~/hooks/search-params";
import { estimateNextSequentialId } from "~/modules/asset/sequential-id.server";
import {
  bulkCreateAssetsFromModel,
  createAsset,
  getAllEntriesForCreateAndEdit,
  updateAssetMainImage,
} from "~/modules/asset/service.server";
import { getInitialPlacementNoteContent } from "~/modules/asset/utils.server";
import {
  createAssetModel,
  getAssetModel,
  getAssetModels,
} from "~/modules/asset-model/service.server";
import { getActiveCustomFields } from "~/modules/custom-field/service.server";
import { getAcademicYear } from "~/modules/ioio-lab-information/service.server";
import { linkPurchaseItemToAsset } from "~/modules/ioio-staff/purchasing.server";
import { getIoioLocationBorrowApprovalPolicies } from "~/modules/ioio-student/location-approval.server";
import { createNote } from "~/modules/note/service.server";
import { assertWhetherQrBelongsToCurrentOrganization } from "~/modules/qr/service.server";
import { buildTagsSet } from "~/modules/tag/service.server";
import type { loader as layoutLoader } from "~/routes/_layout+/_layout";
import { appendToMetaTitle } from "~/utils/append-to-meta-title";
import { extractBarcodesFromFormData } from "~/utils/barcode-form-data.server";
import {
  extractCustomFieldValuesFromPayload,
  mergedSchema,
} from "~/utils/custom-fields";
import type { CustomFieldZodSchema } from "~/utils/custom-fields";
import { sendNotification } from "~/utils/emitter/send-notification.server";
import { makeShelfError } from "~/utils/error";
import {
  assertIsPost,
  payload,
  error,
  getCurrentSearchParams,
  getRefererPath,
  parseData,
} from "~/utils/http.server";
import { wrapUserLinkForNote } from "~/utils/markdoc-wrappers";
import {
  PermissionAction,
  PermissionEntity,
} from "~/utils/permissions/permission.data";
import { requirePermission } from "~/utils/roles.server";
import { slugify } from "~/utils/slugify";

const title = "New asset";
const header = {
  title,
};

function customFieldType(
  type: CustomField["type"]
): CustomFieldZodSchema["type"] {
  switch (type) {
    case "TEXT":
      return "text";
    case "OPTION":
      return "option";
    case "BOOLEAN":
      return "boolean";
    case "DATE":
      return "date";
    case "MULTILINE_TEXT":
      return "multiline_text";
    case "AMOUNT":
      return "amount";
    case "NUMBER":
      return "number";
    default:
      throw new Error(`Unsupported custom field type: ${type}`);
  }
}

type NewAssetPageLoaderData = {
  nextSequentialId: string;
  referer: string | null;
  prefillTitle: string;
  prefillQuantity: number | null;
  locationPolicyRestricted: boolean;
};

function isNewAssetPageLoaderData(
  value: unknown
): value is NewAssetPageLoaderData {
  return (
    typeof value === "object" &&
    value !== null &&
    "nextSequentialId" in value &&
    typeof value.nextSequentialId === "string" &&
    "referer" in value &&
    (typeof value.referer === "string" || value.referer === null) &&
    "prefillTitle" in value &&
    typeof value.prefillTitle === "string" &&
    "prefillQuantity" in value &&
    (typeof value.prefillQuantity === "number" ||
      value.prefillQuantity === null) &&
    "locationPolicyRestricted" in value &&
    typeof value.locationPolicyRestricted === "boolean"
  );
}

export async function loader({ context, request }: LoaderFunctionArgs) {
  const authSession = context.getSession();
  const { userId } = authSession;

  try {
    const { organizationId, currentOrganization } = await requirePermission({
      userId,
      request,
      entity: PermissionEntity.asset,
      action: PermissionAction.create,
    });
    /**
     * We need to check if the QR code passed in the URL belongs to the current org
     * This is relevant whenever the user is trying to link a new asset with an existing QR code
     * */
    await assertWhetherQrBelongsToCurrentOrganization({
      request,
      organizationId,
    });

    const searchParams = getCurrentSearchParams(request);
    const policyLocationId = searchParams.get("policyLocationId");
    if (policyLocationId) {
      const policies = await getIoioLocationBorrowApprovalPolicies({
        organizationId,
        locationIds: [policyLocationId],
      });
      const customFields = await getActiveCustomFields({ organizationId });
      return payload({
        header,
        customFields,
        locationPolicyRestricted: policies.has(policyLocationId),
      });
    }
    if (searchParams.get("assetQueueFields") === "1") {
      const customFields = await getActiveCustomFields({
        organizationId,
        category: searchParams.get("category"),
      });
      return payload({ header, customFields });
    }

    const prefillTitle = (searchParams.get("prefillTitle") ?? "")
      .trim()
      .slice(0, 240);
    const rawPrefillQuantity = Number(searchParams.get("prefillQuantity"));
    const prefillQuantity =
      Number.isSafeInteger(rawPrefillQuantity) &&
      rawPrefillQuantity > 0 &&
      rawPrefillQuantity <= 100000
        ? rawPrefillQuantity
        : null;
    const initialLocationId = searchParams.get("location");
    const initialLocationPolicies = initialLocationId
      ? await getIoioLocationBorrowApprovalPolicies({
          organizationId,
          locationIds: [initialLocationId],
        })
      : new Map();
    const locationPolicyRestricted = Boolean(
      initialLocationId && initialLocationPolicies.has(initialLocationId)
    );

    const [
      { categories, totalCategories, tags, locations, totalLocations },
      customFields,
      nextSequentialId,
      { assetModels, totalAssetModels },
    ] = await Promise.all([
      getAllEntriesForCreateAndEdit({
        organizationId,
        request,
        tagUseFor: TagUseFor.ASSET,
        includeAllLocations: false,
      }),
      getActiveCustomFields({
        organizationId,
        category: searchParams.get("category"),
      }),
      estimateNextSequentialId(organizationId),
      getAssetModels({ organizationId, page: 1, perPage: 100 }),
    ]);

    return payload({
      header,
      categories,
      totalCategories,
      tags,
      totalTags: tags.length,
      locations,
      totalLocations,
      assetModels,
      totalAssetModels,
      currency: currentOrganization?.currency,
      customFields,
      nextSequentialId,
      prefillTitle,
      prefillQuantity,
      locationPolicyRestricted,
      /** Lets Cancel return the user to wherever they opened the form from
       * (assets index, a location, a kit, …). Best-effort: `null` when the
       * Referer header is absent, which the form resolves to its own
       * fallback. @see AssetForm's `cancelTo` */
      referer: getRefererPath(request),
    });
  } catch (cause) {
    const reason = makeShelfError(cause, { userId });
    throw data(error(reason), { status: reason.status });
  }
}

export const meta: MetaFunction<typeof loader> = ({ data }) => [
  { title: data ? appendToMetaTitle(data.header.title) : "" },
];

export const handle = {
  breadcrumb: () => <span>{title}</span>,
};

export async function action({ context, request }: LoaderFunctionArgs) {
  const authSession = context.getSession();
  const { userId } = authSession;

  try {
    assertIsPost(request);

    const { organizationId, canUseBarcodes } = await requirePermission({
      userId,
      request,
      entity: PermissionEntity.asset,
      action: PermissionAction.create,
    });

    /** Here we need to clone the request as we need 2 different streams:
     * 1. Access form data for creating asset
     * 2. Access form data via upload handler to be able to upload the file
     *
     * This solution is based on : https://github.com/remix-run/remix/issues/3971#issuecomment-1222127635
     */
    const clonedRequest = request.clone();

    const formData = await clonedRequest.formData();
    const assetQueueIntent = formData.get("assetQueueIntent");

    const categoryValue = formData.get("category");
    const customFields = await getActiveCustomFields({
      organizationId,
      category: typeof categoryValue === "string" ? categoryValue : null,
    });

    // Pick the same base schema the client used (NewAssetBulkFormSchema
    // tightens assetModelId + nameTemplate + count when `bulk=1`). Both
    // remain `ZodObject`s so `mergedSchema` can still layer the
    // category-driven custom fields on top.
    const isBulkSubmit =
      formData.get("bulk") === "1" || formData.get("bulk") === "true";
    const FormSchema = mergedSchema({
      // Cast the union to the base schema's type — `mergedSchema`'s
      // generic expects a single ZodObject shape. The bulk variant is
      // structurally a superset (same fields, stricter rules).
      baseSchema: (isBulkSubmit
        ? NewAssetBulkFormSchema
        : NewAssetFormSchema) as typeof NewAssetFormSchema,
      customFields: customFields.map((cf) => ({
        id: cf.id,
        name: slugify(cf.name),
        helpText: cf?.helpText || "",
        required: cf.required,
        type: customFieldType(cf.type),
        options: cf.options,
      })),
    });

    const payload = parseData(formData, FormSchema);

    // The Staff creation queue validates every in-memory form before it asks
    // this same route to create any of them. This keeps the existing form
    // schema and route validation as the source of truth.
    if (assetQueueIntent === "validate") {
      return data({ assetQueueValidated: true });
    }
    const purchaseItemId =
      new URL(request.url).searchParams.get("purchaseItemId") ?? "";
    const purchaseReturnYear =
      new URL(request.url).searchParams.get("returnToPurchasing") ?? "";
    const redirectToPurchasing = async (assetId: string) => {
      await linkPurchaseItemToAsset({
        organizationId,
        itemId: purchaseItemId,
        assetId,
      });
      return redirect(
        `/purchasing?year=${encodeURIComponent(
          purchaseReturnYear || getAcademicYear()
        )}&notice=item-linked`
      );
    };

    const customFieldsValues = extractCustomFieldValuesFromPayload({
      payload,
      customFieldDef: customFields,
    });

    const {
      title,
      description,
      category,
      assetModelId,
      qrId,
      newLocationId,
      valuation,
      addAnother,
      type,
      quantity,
      consumptionType,
      unitOfMeasure,
      requiresBorrowApproval,
      requiresStaffPreparation,
      ioioBorrowApprovalOverride,
      ioioStaffPreparationOverride,
      ioioReturnInspectionOverride,
      requiresReturnPhoto,
      maxBorrowDays,
      extensionBorrowDays,
      returnHandling,
    } = payload;

    /** This checks if tags are passed and build the  */
    const tags = buildTagsSet(payload.tags);

    // ── Bulk-create branch ────────────────────────────────────────────
    // When the form was submitted in bulk mode (`bulk=1` hidden input),
    // route through bulkCreateAssetsFromModel instead of createAsset.
    // The `NewAssetBulkFormSchema` picked above already validated
    // `assetModelId` (non-empty), `nameTemplate` (non-empty), and
    // `count` (whole number 2..100). Reaching this branch means those
    // are sound — we still surface server-level errors from
    // `bulkCreateAssetsFromModel` (org-scope + per-row mid-loop).
    if (isBulkSubmit) {
      // The bulk schema (`NewAssetBulkFormSchema`) guarantees these are
      // non-empty / non-NaN by the time we reach here. TS can't narrow
      // through the schema union, so assert locally with a single
      // typed binding rather than `!`-ing each call site.
      const validatedModelId =
        NewAssetBulkFormSchema.shape.assetModelId.parse(assetModelId);
      const count =
        typeof payload.count === "number"
          ? payload.count
          : Number(payload.count ?? 0);
      const startNumber =
        payload.startNumber !== undefined && payload.startNumber !== ""
          ? +payload.startNumber
          : 1;
      const nameTemplate = (payload.nameTemplate ?? "").trim();

      const result = await bulkCreateAssetsFromModel({
        assetModelId: validatedModelId,
        count,
        nameTemplate,
        startNumber,
        organizationId,
        userId: authSession.userId,
        categoryId: category || undefined,
        valuation,
        description,
        locationId: newLocationId || undefined,
        tags,
        customFieldsValues,
        requiresBorrowApproval,
        requiresStaffPreparation,
        ioioBorrowApprovalOverride,
        ioioStaffPreparationOverride,
        ioioReturnInspectionOverride,
        requiresReturnPhoto,
        maxBorrowDays,
        extensionBorrowDays,
        returnHandling,
      });

      // Mid-loop failure: surface the partial-success info to the user.
      if (result.failedAt !== undefined && result.error) {
        if (
          assetQueueIntent === "create" &&
          result.createdAssetIds.length > 0
        ) {
          return data({
            assetQueueCreated: true,
            createdCount: result.createdAssetIds.length,
            warning: `Created ${result.createdAssetIds.length} of ${count} physical units. The remaining units were not created.`,
          });
        }
        return data(error(result.error), { status: result.error.status });
      }

      if (purchaseItemId && result.createdAssetIds[0]) {
        return await redirectToPurchasing(result.createdAssetIds[0]);
      }

      if (assetQueueIntent === "create") {
        try {
          sendNotification({
            title: "Assets created",
            message: `${result.createdAssetIds.length} assets created.`,
            icon: { name: "success", variant: "success" },
            senderId: authSession.userId,
          });
        } catch {
          // Creation has succeeded; a notification failure must not make the
          // client retry this already-created queue draft.
        }
        return data({
          assetQueueCreated: true,
          createdCount: result.createdAssetIds.length,
        });
      }

      // Resolve the model name once so the success modal can render
      // "Created N assets in {Model}" without an extra round-trip.
      const model = await getAssetModel({
        id: validatedModelId,
        organizationId,
      });

      sendNotification({
        title: "Assets created",
        message: `${result.createdAssetIds.length} assets created.`,
        icon: { name: "success", variant: "success" },
        senderId: authSession.userId,
      });

      return data({
        bulkSuccess: {
          createdAssetIds: result.createdAssetIds,
          assetModelId: validatedModelId,
          assetModelName: model.name,
        },
      });
    }

    // An individual product with more than one physical unit is represented
    // by one native AssetModel and one native INDIVIDUAL asset per unit. This
    // keeps the logical product count visible without turning it into a
    // quantity-tracked pool or a native Shelf Kit.
    if (type === AssetType.INDIVIDUAL && quantity && quantity > 1) {
      const modelCategoryId =
        category && category !== "uncategorized" ? category : undefined;
      const model = await createAssetModel({
        name: title,
        description: description || null,
        defaultCategoryId: modelCategoryId,
        defaultValuation: valuation,
        userId: authSession.userId,
        organizationId,
      });
      const result = await bulkCreateAssetsFromModel({
        assetModelId: model.id,
        count: quantity,
        nameTemplate: `${title} #{i}`,
        organizationId,
        userId: authSession.userId,
        categoryId: modelCategoryId,
        valuation,
        description,
        locationId: newLocationId || undefined,
        tags,
        customFieldsValues,
        requiresBorrowApproval,
        requiresStaffPreparation,
        requiresReturnPhoto,
        maxBorrowDays,
        extensionBorrowDays,
        returnHandling,
      });

      if (result.failedAt !== undefined && result.error) {
        if (assetQueueIntent === "create") {
          return data({
            assetQueueCreated: true,
            createdCount: result.createdAssetIds.length,
            warning:
              result.createdAssetIds.length > 0
                ? `Created ${result.createdAssetIds.length} of ${quantity} physical units. The remaining units were not created.`
                : "An asset model was created, but its physical units could not be created. The draft was removed to prevent a duplicate model on retry.",
          });
        }
        return data(error(result.error), { status: result.error.status });
      }

      if (purchaseItemId && result.createdAssetIds[0]) {
        return await redirectToPurchasing(result.createdAssetIds[0]);
      }

      if (assetQueueIntent === "create") {
        try {
          sendNotification({
            title: "Physical units created",
            message: `${result.createdAssetIds.length} physical units were created with individual QR identities.`,
            icon: { name: "success", variant: "success" },
            senderId: authSession.userId,
          });
        } catch {
          // Do not turn a successful physical-unit creation into a retryable
          // error just because its optional notification could not be sent.
        }
        return data({
          assetQueueCreated: true,
          createdCount: result.createdAssetIds.length,
        });
      }

      sendNotification({
        title: "Physical units created",
        message: `${result.createdAssetIds.length} physical units were created with individual QR identities.`,
        icon: { name: "success", variant: "success" },
        senderId: authSession.userId,
      });

      const returnTo = new URL(request.url).searchParams.get("returnTo");
      if (returnTo === "/labels") {
        return redirect(
          `/labels?assetIds=${encodeURIComponent(
            result.createdAssetIds.join(",")
          )}`
        );
      }

      if (addAnother) {
        return redirectDocument(`/assets/new?`);
      }

      return redirect(`/assets`);
    }

    /** Extract barcode data from form only if barcodes are enabled */
    const barcodes = canUseBarcodes
      ? extractBarcodesFromFormData(formData)
      : [];

    let resolvedAssetModelId = assetModelId || undefined;
    if (type === AssetType.INDIVIDUAL && !resolvedAssetModelId) {
      const modelCategoryId =
        category && category !== "uncategorized" ? category : undefined;
      const model = await createAssetModel({
        name: title,
        description: description || null,
        defaultCategoryId: modelCategoryId,
        defaultValuation: valuation,
        userId: authSession.userId,
        organizationId,
      });
      resolvedAssetModelId = model.id;
    }

    const asset = await createAsset({
      organizationId,
      title,
      description,
      userId: authSession.userId,
      categoryId: category,
      assetModelId: resolvedAssetModelId,
      locationId: newLocationId,
      qrId,
      tags,
      valuation,
      customFieldsValues,
      barcodes,
      type,
      quantity: type === AssetType.QUANTITY_TRACKED ? quantity : undefined,
      consumptionType:
        type === AssetType.QUANTITY_TRACKED ? consumptionType : undefined,
      unitOfMeasure:
        type === AssetType.QUANTITY_TRACKED ? unitOfMeasure : undefined,
      requiresBorrowApproval,
      requiresStaffPreparation,
      ioioBorrowApprovalOverride,
      ioioStaffPreparationOverride,
      ioioReturnInspectionOverride,
      requiresReturnPhoto,
      maxBorrowDays,
      extensionBorrowDays,
      returnHandling,
    });

    // `asset.user` is the full User row (createAsset includes `user: true`), so
    // it is passed whole: `wrapUserLinkForNote` prefers `displayName`, and
    // hand-picking first+last renamed anyone who had set one.
    const actor = wrapUserLinkForNote(asset.user);

    // Run independent post-creation tasks in parallel
    const postCreationTasks: Promise<unknown>[] = [
      updateAssetMainImage({
        request,
        assetId: asset.id,
        userId: authSession.userId,
        organizationId,
        isNewAsset: true,
        allowEmptyFile: true,
      }),
      createNote({
        content: `Asset was created by ${actor}.`,
        type: "UPDATE",
        userId: authSession.userId,
        assetId: asset.id,
        organizationId,
      }),
    ];

    // Shared with the mobile create route — the primary-placement selection, the
    // QT-aware phrasing and the actor mapping all live in the helper, so the two
    // routes cannot drift on how they name the person or count the units.
    const placementNote = getInitialPlacementNoteContent(asset);
    if (placementNote) {
      postCreationTasks.push(
        createNote({
          content: placementNote,
          type: "UPDATE",
          userId: authSession.userId,
          assetId: asset.id,
          organizationId,
        })
      );
    }

    if (assetQueueIntent === "create") {
      // Asset creation has succeeded at this point. A failure in a follow-up
      // image upload or note must not make the client retry and create a
      // duplicate asset, so return the created state with a warning instead.
      const results = await Promise.allSettled(postCreationTasks);
      const failedTaskCount = results.filter(
        (task) => task.status === "rejected"
      ).length;

      try {
        sendNotification({
          title: "Asset created",
          message: "Your asset has been created successfully",
          icon: { name: "success", variant: "success" },
          senderId: authSession.userId,
        });
      } catch {
        // Asset creation and follow-up writes already completed; notification
        // failure must not make the queue retry and duplicate the asset.
      }

      return data({
        assetQueueCreated: true,
        createdCount: 1,
        warning:
          failedTaskCount > 0
            ? "The asset was created, but some follow-up details could not be saved."
            : undefined,
      });
    }

    await Promise.all(postCreationTasks);

    if (purchaseItemId) {
      return await redirectToPurchasing(asset.id);
    }

    sendNotification({
      title: "Asset created",
      message: "Your asset has been created successfully",
      icon: { name: "success", variant: "success" },
      senderId: authSession.userId,
    });

    const returnTo = new URL(request.url).searchParams.get("returnTo");
    if (returnTo === "/labels") {
      return redirect(`/labels?assetId=${encodeURIComponent(asset.id)}`);
    }

    /** If the user used the add-another button, we reload the document to reset the form */
    if (addAnother) {
      return redirectDocument(`/assets/new?`);
    }

    return redirect(`/assets`);
  } catch (cause) {
    const reason = makeShelfError(cause, { userId });
    return data(error(reason), { status: reason.status });
  }
}

export default function NewAssetPage() {
  const title = useAtomValue(dynamicTitleAtom);
  const loaderData = useLoaderData<typeof loader>();
  const fullPageData = isNewAssetPageLoaderData(loaderData)
    ? loaderData
    : undefined;
  const nextSequentialId = fullPageData?.nextSequentialId;
  const referer = fullPageData?.referer;
  const prefillTitle = fullPageData?.prefillTitle;
  const prefillQuantity = fullPageData?.prefillQuantity;
  const locationPolicyRestricted =
    fullPageData?.locationPolicyRestricted ?? false;
  const { customFields } = loaderData;
  const layoutData = useRouteLoaderData<typeof layoutLoader>(
    "routes/_layout+/_layout"
  );
  const [searchParams] = useSearchParams();
  const qrId = searchParams.get("qrId");

  // Get category from URL params or use the default passed prop
  const categoryFromUrl = searchParams.get("category");

  // Bulk-create mode flag — set via `?bulk=1` query param from the
  // `+New` Popover dropdown on /assets, or from the asset form itself
  // when the user enables bulk-create after selecting a model. The
  // page header label and the form's field layout both branch on this.
  const bulkMode = searchParams.get("bulk") === "1";
  const queueEligible =
    Boolean(layoutData?.isIoioStaff) &&
    !bulkMode &&
    !qrId &&
    !searchParams.has("purchaseItemId") &&
    !searchParams.has("returnTo") &&
    !searchParams.has("returnToPurchasing");

  return (
    <div className="relative">
      <Header
        title={
          title ? title : bulkMode ? "Bulk create assets" : "Untitled Asset"
        }
      />
      <div>
        {queueEligible ? (
          <IoioAssetCreationQueue
            initialValues={{
              title: prefillTitle || undefined,
              quantity: prefillQuantity ?? undefined,
              qrId,
              categoryId: categoryFromUrl,
              locationId: searchParams.get("location"),
              locationPolicyRestricted,
              sequentialId: nextSequentialId,
              referer,
              customFields,
            }}
          />
        ) : (
          <IoioAssetCreateForm
            title={prefillTitle || undefined}
            quantity={prefillQuantity ?? undefined}
            qrId={qrId}
            categoryId={categoryFromUrl}
            locationId={searchParams.get("location")}
            locationPolicyRestricted={locationPolicyRestricted}
            sequentialId={nextSequentialId}
            bulkMode={bulkMode}
            showAssetModel={false}
            referer={referer}
          />
        )}
      </div>
    </div>
  );
}
