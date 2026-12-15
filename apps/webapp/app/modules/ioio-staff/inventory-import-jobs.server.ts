import { createHash, randomUUID } from "node:crypto";
import { db } from "~/database/db.server";
import { getSupabaseAdmin } from "~/integrations/supabase/client";
import { Logger } from "~/utils/logger";
import { requireIoioStaffAccess } from "./access.server";
import type { ImportHelperResponse } from "./import-helper-contract.server";
import {
  assertStaffInventoryPdfUpload,
  getStaffInventoryImportProposal,
  STAFF_IMPORT_REVIEW_RETENTION_MS,
} from "./inventory-import.server";

export const IMPORT_ANALYSIS_OPERATION = "STAFF_IMPORT_ANALYSIS";
export const IMPORT_ANALYSIS_JOB = "STAFF_IMPORT_ANALYSIS_JOB";
export const IMPORT_ANALYSIS_ACTIVE_STATES = [
  "QUEUED",
  "EXTRACTING",
  "ANALYZING",
];
export const IMPORT_ANALYSIS_MAX_ATTEMPTS = 3;
export const IMPORT_ANALYSIS_LEASE_MS = 300_000;
const PDF_BUCKET = "files";

type JobWrittenState = {
  objectPath: string;
  filename: string;
  fileSha256: string;
  proposalOperationId?: string;
  chunkResults?: Record<string, unknown>;
};

export type StaffInventoryImportJobStatus = {
  operationId: string;
  state: string;
  attempt: number;
  filename: string;
  createdAt: string;
  proposal: Awaited<ReturnType<typeof getStaffInventoryImportProposal>> | null;
  failureMessage: string | null;
};

function safeFailureMessage(error: unknown) {
  if (
    error instanceof Error &&
    /PDF|document|Claude|helper|analyz|review|smaller|OCR/i.test(error.message)
  )
    return error.message;
  return "The PDF could not be analyzed. Try uploading it again.";
}

export async function enqueueStaffInventoryImport({
  context,
  request,
  file,
}: {
  context: Parameters<typeof requireIoioStaffAccess>[0]["context"];
  request: Request;
  file: File;
}) {
  const { organizationId, userId } = await requireIoioStaffAccess({
    context,
    request,
  });
  await assertStaffInventoryPdfUpload(file);
  const bytes = Buffer.from(await file.arrayBuffer());
  const fileSha256 = createHash("sha256").update(bytes).digest("hex");
  const operationId = randomUUID();
  const objectPath = `ioio-inventory-imports/${organizationId}/${operationId}.pdf`;
  const storage = getSupabaseAdmin().storage.from(PDF_BUCKET);
  const uploaded = await storage.upload(objectPath, bytes, {
    contentType: "application/pdf",
    upsert: false,
  });
  if (uploaded.error) throw new Error("The uploaded PDF could not be saved.");

  try {
    const queuedId = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ioio-import-analysis:${organizationId}:${fileSha256}`}))`;
      const active = await tx.ioioImportItem.findFirst({
        where: {
          organizationId,
          kind: IMPORT_ANALYSIS_JOB,
          identityKey: fileSha256,
          status: { in: IMPORT_ANALYSIS_ACTIVE_STATES },
        },
        orderBy: { createdAt: "desc" },
        select: { operationId: true },
      });
      if (active) return active.operationId;
      const prepared = await tx.ioioWriteOperation.findFirst({
        where: {
          organizationId,
          operationType: "INVENTORY_IMPORT",
          fileSha256,
          status: "PREPARED",
          createdAt: {
            gte: new Date(Date.now() - STAFF_IMPORT_REVIEW_RETENTION_MS),
          },
        },
        orderBy: { createdAt: "desc" },
        select: { id: true },
      });
      await tx.ioioWriteOperation.create({
        data: {
          id: operationId,
          userId,
          organizationId,
          operationType: IMPORT_ANALYSIS_OPERATION,
          source: "IOIO_STAFF_ASSISTANT",
          status: prepared ? "READY" : "QUEUED",
          idempotencyKey: `staff-import-analysis:${operationId}`,
          reportType: IMPORT_ANALYSIS_OPERATION,
          description: "",
        },
      });
      await tx.ioioImportItem.create({
        data: {
          operationId,
          organizationId,
          rowKey: "document",
          identityKey: fileSha256,
          kind: IMPORT_ANALYSIS_JOB,
          status: prepared ? "READY" : "QUEUED",
          idempotencyKey: `staff-import-analysis-job:${operationId}`,
          expectedPrior: { filename: file.name.slice(0, 200), fileSha256 },
          writtenState: {
            objectPath,
            filename: file.name.slice(0, 200),
            fileSha256,
            ...(prepared ? { proposalOperationId: prepared.id } : {}),
          } satisfies JobWrittenState,
        },
      });
      return operationId;
    });
    if (queuedId !== operationId) {
      await storage.remove([objectPath]);
    } else {
      const item = await db.ioioImportItem.findFirst({
        where: { operationId, organizationId, kind: IMPORT_ANALYSIS_JOB },
        select: { status: true },
      });
      if (item?.status === "READY") await storage.remove([objectPath]);
    }
    Logger.info({
      event: "ioio_inventory_import_job_enqueued",
      operationId: queuedId,
      organizationId,
      uploadedBytes: bytes.length,
      reusedActiveJob: queuedId !== operationId,
    });
    return { operationId: queuedId };
  } catch (error) {
    await storage.remove([objectPath]);
    throw error;
  }
}

export async function readStaffInventoryImportJob({
  context,
  request,
  operationId,
}: {
  context: Parameters<typeof requireIoioStaffAccess>[0]["context"];
  request: Request;
  operationId: string;
}): Promise<StaffInventoryImportJobStatus> {
  const { organizationId } = await requireIoioStaffAccess({ context, request });
  const item = await db.ioioImportItem.findFirst({
    where: {
      operationId,
      organizationId,
      kind: IMPORT_ANALYSIS_JOB,
    },
    include: { operation: { select: { createdAt: true } } },
  });
  if (!item) throw new Error("This import job is no longer available.");
  const state = item.status;
  const writtenState = (item.writtenState ?? {}) as JobWrittenState;
  const proposalOperationId = writtenState.proposalOperationId;
  const proposal =
    state === "READY" && proposalOperationId
      ? await getStaffInventoryImportProposal({
          context,
          request,
          operationId: proposalOperationId,
        })
      : null;
  return {
    operationId,
    state,
    attempt: item.attempt,
    filename: writtenState.filename ?? "Uploaded PDF",
    createdAt: item.operation.createdAt.toISOString(),
    proposal,
    failureMessage:
      state === "FAILED"
        ? safeFailureMessage(item.errorMessage ?? item.errorCode)
        : null,
  };
}

export async function findActiveStaffInventoryImportJob({
  context,
  request,
}: {
  context: Parameters<typeof requireIoioStaffAccess>[0]["context"];
  request: Request;
}) {
  const { organizationId } = await requireIoioStaffAccess({ context, request });
  const active = await db.ioioImportItem.findFirst({
    where: {
      organizationId,
      kind: IMPORT_ANALYSIS_JOB,
      status: { in: IMPORT_ANALYSIS_ACTIVE_STATES },
      operation: {
        operationType: IMPORT_ANALYSIS_OPERATION,
        status: { in: IMPORT_ANALYSIS_ACTIVE_STATES },
      },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { operationId: true },
  });
  if (!active) return null;
  return readStaffInventoryImportJob({
    context,
    request,
    operationId: active.operationId,
  });
}

export async function cancelStaffInventoryImportJob({
  context,
  request,
  operationId,
}: {
  context: Parameters<typeof requireIoioStaffAccess>[0]["context"];
  request: Request;
  operationId: string;
}) {
  const { organizationId } = await requireIoioStaffAccess({ context, request });
  const updated = await db.$transaction(async (tx) => {
    const item = await tx.ioioImportItem.findFirst({
      where: {
        operationId,
        organizationId,
        kind: IMPORT_ANALYSIS_JOB,
        status: { in: IMPORT_ANALYSIS_ACTIVE_STATES },
      },
      select: { id: true, writtenState: true },
    });
    if (!item) return null;
    await tx.ioioImportItem.updateMany({
      where: {
        id: item.id,
        organizationId,
        status: { in: IMPORT_ANALYSIS_ACTIVE_STATES },
      },
      data: { status: "CANCELLED", heartbeatAt: null, errorCode: null },
    });
    await tx.ioioWriteOperation.updateMany({
      where: {
        id: operationId,
        organizationId,
        operationType: IMPORT_ANALYSIS_OPERATION,
        status: { in: IMPORT_ANALYSIS_ACTIVE_STATES },
      },
      data: { status: "CANCELLED", completedAt: new Date() },
    });
    return (item.writtenState ?? {}) as JobWrittenState;
  });
  if (updated?.objectPath) {
    await getSupabaseAdmin()
      .storage.from(PDF_BUCKET)
      .remove([updated.objectPath]);
  }
  return { operationId, cancelled: Boolean(updated) };
}

export async function retryStaffInventoryImportJob({
  context,
  request,
  operationId,
}: {
  context: Parameters<typeof requireIoioStaffAccess>[0]["context"];
  request: Request;
  operationId: string;
}) {
  const { organizationId } = await requireIoioStaffAccess({ context, request });
  const retried = await db.$transaction(async (tx) => {
    const item = await tx.ioioImportItem.findFirst({
      where: {
        operationId,
        organizationId,
        kind: IMPORT_ANALYSIS_JOB,
        status: "FAILED",
        attempt: { lt: IMPORT_ANALYSIS_MAX_ATTEMPTS },
      },
      select: { id: true },
    });
    if (!item) return false;
    const updated = await tx.ioioImportItem.updateMany({
      where: { id: item.id, organizationId, status: "FAILED" },
      data: {
        status: "QUEUED",
        heartbeatAt: null,
        errorCode: null,
        errorMessage: null,
      },
    });
    if (!updated.count) return false;
    await tx.ioioWriteOperation.updateMany({
      where: {
        id: operationId,
        organizationId,
        operationType: IMPORT_ANALYSIS_OPERATION,
        status: "FAILED",
      },
      data: { status: "QUEUED", completedAt: null },
    });
    return true;
  });
  return { operationId, retried };
}

export async function setImportAnalysisState({
  operationId,
  organizationId,
  expectedHeartbeat,
  state,
  writtenState,
}: {
  operationId: string;
  organizationId: string;
  expectedHeartbeat: Date;
  state: string;
  writtenState?: JobWrittenState;
}) {
  const nextLease = new Date(Date.now() + IMPORT_ANALYSIS_LEASE_MS);
  await db.$transaction(async (tx) => {
    const updated = await tx.ioioImportItem.updateMany({
      where: {
        operationId,
        organizationId,
        kind: IMPORT_ANALYSIS_JOB,
        status: { in: IMPORT_ANALYSIS_ACTIVE_STATES },
        heartbeatAt: expectedHeartbeat,
        operation: { status: { in: IMPORT_ANALYSIS_ACTIVE_STATES } },
      },
      data: {
        status: state,
        heartbeatAt: nextLease,
        ...(writtenState ? { writtenState } : {}),
      },
    });
    if (!updated.count) throw new Error("The import analysis job lease ended.");
    const operationUpdated = await tx.ioioWriteOperation.updateMany({
      where: {
        id: operationId,
        organizationId,
        operationType: IMPORT_ANALYSIS_OPERATION,
        status: { in: IMPORT_ANALYSIS_ACTIVE_STATES },
      },
      data: { status: state },
    });
    if (!operationUpdated.count)
      throw new Error("The import analysis operation lease ended.");
  });
  return nextLease;
}

export async function persistImportChunkResult({
  operationId,
  organizationId,
  key,
  proposal,
  expectedHeartbeat,
}: {
  operationId: string;
  organizationId: string;
  key: string;
  proposal: unknown;
  expectedHeartbeat: Date;
}) {
  const updated = await db.$executeRaw`
    UPDATE "IoioImportItem"
    SET "writtenState" = jsonb_set(
      COALESCE("writtenState", '{}'::jsonb),
      ARRAY['chunkResults', ${key}], ${JSON.stringify(proposal)}::jsonb, true
    )
    WHERE "operationId" = ${operationId} AND "organizationId" = ${organizationId}
      AND "kind" = ${IMPORT_ANALYSIS_JOB}
      AND status IN ('EXTRACTING', 'ANALYZING')
      AND "heartbeatAt" = ${expectedHeartbeat}
  `;
  if (!updated) throw new Error("The import analysis job lease ended.");
}

export async function readImportChunkResult({
  operationId,
  organizationId,
  key,
}: {
  operationId: string;
  organizationId: string;
  key: string;
}) {
  const [row] = await db.$queryRaw<{ result: unknown }[]>`
    SELECT "writtenState"->'chunkResults'->${key} AS result
    FROM "IoioImportItem"
    WHERE "operationId" = ${operationId} AND "organizationId" = ${organizationId}
      AND "kind" = ${IMPORT_ANALYSIS_JOB}
  `;
  if (!row?.result || typeof row.result !== "object") return null;
  return row.result as ImportHelperResponse;
}

export async function finishImportAnalysisJob({
  operationId,
  organizationId,
  expectedHeartbeat,
  state,
  proposalOperationId,
  errorMessage,
}: {
  operationId: string;
  organizationId: string;
  expectedHeartbeat: Date;
  state: "READY" | "FAILED";
  proposalOperationId?: string;
  errorMessage?: string;
}) {
  return db.$transaction(async (tx) => {
    const item = await tx.ioioImportItem.findFirst({
      where: { operationId, organizationId, kind: IMPORT_ANALYSIS_JOB },
      select: { writtenState: true },
    });
    const writtenState = { ...((item?.writtenState ?? {}) as JobWrittenState) };
    if (proposalOperationId)
      writtenState.proposalOperationId = proposalOperationId;
    if (state === "READY") delete writtenState.chunkResults;
    const updated = await tx.ioioImportItem.updateMany({
      where: {
        operationId,
        organizationId,
        kind: IMPORT_ANALYSIS_JOB,
        status: { in: IMPORT_ANALYSIS_ACTIVE_STATES },
        heartbeatAt: expectedHeartbeat,
        operation: { status: { in: IMPORT_ANALYSIS_ACTIVE_STATES } },
      },
      data: {
        status: state,
        heartbeatAt: null,
        writtenState,
        errorCode: state === "FAILED" ? "ANALYSIS_FAILED" : null,
        errorMessage: state === "FAILED" ? errorMessage : null,
      },
    });
    if (!updated.count) return false;
    const operationUpdated = await tx.ioioWriteOperation.updateMany({
      where: {
        id: operationId,
        organizationId,
        operationType: IMPORT_ANALYSIS_OPERATION,
        status: { in: IMPORT_ANALYSIS_ACTIVE_STATES },
      },
      data: { status: state, completedAt: new Date() },
    });
    if (!operationUpdated.count)
      throw new Error("The import analysis operation lease ended.");
    return true;
  });
}
