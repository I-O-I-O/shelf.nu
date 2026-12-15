import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { data } from "react-router";
import { z } from "zod";
import {
  cancelStaffInventoryImportJob,
  readStaffInventoryImportJob,
  retryStaffInventoryImportJob,
} from "~/modules/ioio-staff/inventory-import-jobs.server";

const operationIdSchema = z.string().min(1).max(100);

function safeProposal(
  proposal: Awaited<ReturnType<typeof readStaffInventoryImportJob>>["proposal"]
) {
  if (!proposal) return null;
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
  try {
    const operationId = operationIdSchema.parse(
      new URL(request.url).searchParams.get("operationId")
    );
    const job = await readStaffInventoryImportJob({
      context,
      request,
      operationId,
    });
    return data({
      error: null,
      job: { ...job, proposal: safeProposal(job.proposal) },
    });
  } catch (error) {
    return data(
      {
        error: {
          message:
            error instanceof Error
              ? error.message
              : "Import progress is temporarily unavailable.",
        },
      },
      { status: 200 }
    );
  }
}

export async function action({ context, request }: ActionFunctionArgs) {
  try {
    const formData = await request.formData();
    const operationId = operationIdSchema.parse(formData.get("operationId"));
    const intent = formData.get("intent");
    const result =
      intent === "retry"
        ? await retryStaffInventoryImportJob({ context, request, operationId })
        : await cancelStaffInventoryImportJob({
            context,
            request,
            operationId,
          });
    return data({ error: null, ...result });
  } catch (error) {
    return data(
      {
        error: {
          message:
            error instanceof Error
              ? error.message
              : "Import could not be cancelled.",
        },
      },
      { status: 200 }
    );
  }
}
