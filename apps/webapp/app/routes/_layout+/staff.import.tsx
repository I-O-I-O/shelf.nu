import type {
  ActionFunctionArgs,
  LoaderFunctionArgs,
  MetaFunction,
} from "react-router";
import { data, Link, redirect, useLoaderData } from "react-router";
import { z } from "zod";
import { StaffImportPanel } from "~/components/ioio-staff/staff-import-panel";
import Header from "~/components/layout/header";
import { requireIoioStaffAccess } from "~/modules/ioio-staff/access.server";
import {
  previewStaffImportUndo,
  undoStaffImport,
} from "~/modules/ioio-staff/import-undo.server";
import {
  enqueueStaffInventoryImport,
  findActiveStaffInventoryImportJob,
  readStaffInventoryImportJob,
} from "~/modules/ioio-staff/inventory-import-jobs.server";
import {
  applyStaffInventoryImport,
  cancelStaffInventoryImport,
  skipStaffInventoryImportRow,
  getStaffInventoryImportDrafts,
  getStaffInventoryImportProposal,
  saveStaffInventoryImportDraft,
} from "~/modules/ioio-staff/inventory-import.server";
import type { StaffImportProposal } from "~/modules/ioio-staff/inventory-import.server";
import { appendToMetaTitle } from "~/utils/append-to-meta-title";
import { makeShelfError, ShelfError } from "~/utils/error";
import { error, payload } from "~/utils/http.server";
import {
  PermissionAction,
  PermissionEntity,
} from "~/utils/permissions/permission.data";
import { requirePermission } from "~/utils/roles.server";

const ImportIntentSchema = z.enum([
  "analyze-file",
  "apply-import",
  "apply-row",
  "apply-selected",
  "cancel-import",
  "skip-row",
  "save-draft",
  "revert-row",
  "revert-selected",
  "preview-undo-import",
  "undo-import",
]);

// Earlier drafts retain their original proposal hashes in the ledger. Strip
// obsolete image data only when sending those drafts to the review interface.
function reviewProposal(proposal: StaffImportProposal) {
  return {
    ...proposal,
    rows: proposal.rows.map(
      ({
        productImageProposal: _image,
        existingAssetModelImageUrl: _modelImage,
        existingAssetModelThumbnailUrl: _modelThumbnail,
        acceptSuggestedImage: _approvedImage,
        ...row
      }) => row
    ),
  };
}

export async function loader({ context, request }: LoaderFunctionArgs) {
  const { userId } = await requireIoioStaffAccess({
    context,
    request,
  });
  const requestUrl = new URL(request.url);
  if (requestUrl.searchParams.has("format")) {
    requestUrl.searchParams.delete("format");
    return redirect(`${requestUrl.pathname}${requestUrl.search}`);
  }
  let canCreateCategory = false;
  try {
    await requirePermission({
      userId,
      request,
      entity: PermissionEntity.category,
      action: PermissionAction.create,
    });
    canCreateCategory = true;
  } catch {
    canCreateCategory = false;
  }
  const operationId = new URL(request.url).searchParams.get("importOperation");
  const importJobId = new URL(request.url).searchParams.get("importJob");
  let importNotice: string | null = null;
  let importJob: Awaited<
    ReturnType<typeof readStaffInventoryImportJob>
  > | null = null;
  if (importJobId) {
    try {
      importJob = await readStaffInventoryImportJob({
        context,
        request,
        operationId: importJobId,
      });
    } catch (cause) {
      const reason = makeShelfError(cause);
      importNotice = reason.message;
    }
  } else if (!operationId) {
    try {
      importJob = await findActiveStaffInventoryImportJob({ context, request });
    } catch {
      importNotice = "Import progress is temporarily unavailable.";
    }
  }
  const allSavedDrafts = await getStaffInventoryImportDrafts({
    context,
    request,
  });
  let importProposal = null;
  importNotice = importJob?.failureMessage ?? importNotice;
  if (importJob?.proposal) importProposal = importJob.proposal;
  if (operationId) {
    try {
      importProposal = await getStaffInventoryImportProposal({
        context,
        request,
        operationId,
      });
    } catch (cause) {
      const reason = makeShelfError(cause);
      if (reason.message.includes("no longer available")) {
        importNotice =
          "This import proposal expired or is no longer available. Start a new import to continue.";
      } else {
        throw data(error(reason), { status: reason.status });
      }
    }
  }
  return payload({
    header: { title: "Import inventory" },
    importProposal: importProposal ? reviewProposal(importProposal) : null,
    importNotice,
    importJob,
    canCreateCategory,
    savedDrafts: allSavedDrafts.filter(
      (draft) => draft.operationId !== operationId
    ),
  });
}

export async function action({ context, request }: ActionFunctionArgs) {
  let userId: string | undefined;
  try {
    ({ userId } = await requireIoioStaffAccess({ context, request }));
    const formData = await request.formData();
    const parsedIntent = ImportIntentSchema.safeParse(formData.get("intent"));
    if (!parsedIntent.success) {
      throw new ShelfError({
        cause: parsedIntent.error,
        message: "This import action is no longer available.",
        label: "Assets",
        status: 400,
        shouldBeCaptured: false,
      });
    }
    const intent = parsedIntent.data;

    if (intent === "analyze-file") {
      const file = formData.get("file");
      if (!(file instanceof File)) {
        throw new ShelfError({
          cause: null,
          message: "Choose a PDF file to review.",
          label: "Assets",
          status: 400,
          shouldBeCaptured: false,
        });
      }
      const job = await enqueueStaffInventoryImport({
        context,
        request,
        file,
      });
      return payload({
        kind: "import-job-queued" as const,
        operationId: job.operationId,
      });
    }

    const operationId = z
      .string()
      .min(1)
      .max(100)
      .parse(formData.get("operationId"));
    if (intent === "revert-row" || intent === "revert-selected") {
      throw new ShelfError({
        cause: null,
        message:
          "Inventory import cannot delete or undo Shelf inventory. Use the separate Shelf inventory workflow.",
        label: "Assets",
        status: 403,
        shouldBeCaptured: false,
      });
    }
    if (intent === "preview-undo-import") {
      return payload({
        kind: "import-undo-preview" as const,
        preview: await previewStaffImportUndo({
          context,
          request,
          operationId,
        }),
      });
    }
    if (intent === "undo-import") {
      const confirmation = z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .parse(formData.get("confirmation"));
      return payload({
        kind: "import-undo-result" as const,
        preview: await undoStaffImport({
          context,
          request,
          operationId,
          confirmation,
        }),
      });
    }
    if (intent === "save-draft") {
      const reviewDecisions = formData.get("reviewDecisions");
      if (typeof reviewDecisions !== "string") {
        throw new ShelfError({
          cause: null,
          message: "The review draft could not be saved. Reload and try again.",
          label: "Assets",
          status: 400,
          shouldBeCaptured: false,
        });
      }
      const result = await saveStaffInventoryImportDraft({
        context,
        request,
        operationId,
        reviewDecisions,
      });
      return payload({ kind: "import-draft-saved" as const, ...result });
    }
    if (intent === "skip-row") {
      const rowNumber = z.coerce
        .number()
        .int()
        .positive()
        .parse(formData.get("rowNumber"));
      const proposalHash = z
        .string()
        .min(1)
        .parse(formData.get("proposalHash"));
      const result = await skipStaffInventoryImportRow({
        context,
        request,
        operationId,
        proposalHash,
        rowNumber,
      });
      if ("status" in result)
        return payload({ kind: "import-in-progress" as const, operationId });
      const proposal = await getStaffInventoryImportProposal({
        context,
        request,
        operationId,
      });
      return payload({
        kind: "import-row-skipped" as const,
        proposal: reviewProposal(proposal),
        rowNumber,
      });
    }
    if (intent === "cancel-import") {
      const result = await cancelStaffInventoryImport({
        context,
        request,
        operationId,
      });
      return payload({ kind: "import-cancelled" as const, result });
    }

    const rawPdfDecisions = formData.get("pdfDecisions");
    const rawReviewDecisions = formData.get("reviewDecisions");
    const rawProposalHash = formData.get("proposalHash");
    const applyOnlyRowNumber =
      intent === "apply-row"
        ? z.coerce.number().int().positive().parse(formData.get("rowNumber"))
        : undefined;
    if (typeof rawProposalHash !== "string") {
      throw new ShelfError({
        cause: null,
        message: "Reload the import proposal and confirm it again.",
        label: "Assets",
        status: 400,
        shouldBeCaptured: false,
      });
    }
    const result = await applyStaffInventoryImport({
      context,
      request,
      operationId,
      proposalHash: rawProposalHash,
      allowSameFileReimport: formData.get("allowSameFileReimport") === "true",
      applyOnlyRowNumber,
      applyOnlyRowNumbers:
        intent === "apply-selected"
          ? z
              .array(z.number().int().positive())
              .min(1)
              .max(1000)
              .parse(JSON.parse(String(formData.get("rowNumbers"))))
          : undefined,
      pdfDecisions:
        typeof rawPdfDecisions === "string" ? rawPdfDecisions : null,
      reviewDecisions:
        typeof rawReviewDecisions === "string" ? rawReviewDecisions : null,
    });
    if ("status" in result) {
      if (result.status === "NEEDS_REVIEW")
        return payload({
          error: null,
          kind: "import-review-blocked" as const,
          ...result,
        });
      if (result.status === "DUPLICATE") {
        return payload({
          kind: "import-duplicate" as const,
          duplicate: result,
        });
      }
      return payload({
        kind: "import-in-progress" as const,
        operationId: result.operationId,
      });
    }
    if (result.remainingRows && result.remainingRows > 0) {
      const proposal = await getStaffInventoryImportProposal({
        context,
        request,
        operationId,
      });
      return payload({
        kind: "import-partial" as const,
        proposal: reviewProposal(proposal),
        result,
      });
    }
    const proposal = await getStaffInventoryImportProposal({
      context,
      request,
      operationId,
    });
    return payload({
      kind: "import-complete" as const,
      proposal: reviewProposal(proposal),
      result,
    });
  } catch (cause) {
    const reason = userId
      ? makeShelfError(cause, { userId })
      : makeShelfError(cause);
    return data(error(reason), { status: reason.status });
  }
}

export const meta: MetaFunction<typeof loader> = ({ data }) => [
  { title: data ? appendToMetaTitle(data.header.title) : "Import inventory" },
];

export const handle = {
  breadcrumb: () => <Link to="/staff/import">Import</Link>,
};

export default function StaffImportPage() {
  const {
    importProposal,
    importNotice,
    importJob,
    canCreateCategory,
    savedDrafts,
  } = useLoaderData<typeof loader>();
  return (
    <div>
      <Header hideQuickFind />
      <div className="mx-auto max-w-5xl py-6">
        <StaffImportPanel
          actionPath="/staff/import"
          initialProposal={importProposal}
          initialNotice={importNotice}
          initialJob={importJob}
          canCreateCategory={canCreateCategory}
          savedDrafts={savedDrafts}
        />
      </div>
    </div>
  );
}
