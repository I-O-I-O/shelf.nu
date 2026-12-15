import { db } from "~/database/db.server";
import { getSupabaseAdmin } from "~/integrations/supabase/client";
import { Logger } from "~/utils/logger";
import {
  finishImportAnalysisJob,
  IMPORT_ANALYSIS_ACTIVE_STATES,
  IMPORT_ANALYSIS_JOB,
  IMPORT_ANALYSIS_LEASE_MS,
  IMPORT_ANALYSIS_MAX_ATTEMPTS,
  IMPORT_ANALYSIS_OPERATION,
  persistImportChunkResult,
  readImportChunkResult,
  setImportAnalysisState,
} from "./inventory-import-jobs.server";
import { prepareStaffInventoryImport } from "./inventory-import.server";

type ClaimedImportJob = {
  operationId: string;
  organizationId: string;
  userId: string;
  heartbeatAt: Date;
  attempt: number;
  writtenState: {
    objectPath: string;
    filename: string;
  };
};

export async function claimInventoryImportJob(): Promise<ClaimedImportJob | null> {
  return db.$transaction(
    async (tx) => {
      const [lock] = await tx.$queryRaw<{ locked: boolean }[]>`
      SELECT pg_try_advisory_xact_lock(hashtext('ioio-import-analysis-worker')) AS locked
    `;
      if (!lock?.locked) return null;
      const now = new Date();
      const active = await tx.ioioImportItem.findFirst({
        where: {
          kind: IMPORT_ANALYSIS_JOB,
          status: { in: ["EXTRACTING", "ANALYZING"] },
          heartbeatAt: { gt: now },
          operation: {
            operationType: IMPORT_ANALYSIS_OPERATION,
            status: { in: IMPORT_ANALYSIS_ACTIVE_STATES },
          },
        },
        select: { id: true },
      });
      if (active) return null;
      const item = await tx.ioioImportItem.findFirst({
        where: {
          kind: IMPORT_ANALYSIS_JOB,
          operation: {
            operationType: IMPORT_ANALYSIS_OPERATION,
            status: { in: IMPORT_ANALYSIS_ACTIVE_STATES },
          },
          status: { in: IMPORT_ANALYSIS_ACTIVE_STATES },
          OR: [{ heartbeatAt: null }, { heartbeatAt: { lte: now } }],
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        include: { operation: { select: { userId: true } } },
      });
      if (!item) return null;
      if (item.attempt >= IMPORT_ANALYSIS_MAX_ATTEMPTS) {
        await tx.ioioImportItem.updateMany({
          where: {
            id: item.id,
            organizationId: item.organizationId,
            heartbeatAt: item.heartbeatAt,
          },
          data: {
            status: "FAILED",
            heartbeatAt: null,
            errorCode: "WORKER_RESTART_LIMIT",
            errorMessage:
              "PDF analysis stopped after repeated worker restarts.",
          },
        });
        await tx.ioioWriteOperation.updateMany({
          where: {
            id: item.operationId,
            organizationId: item.organizationId,
            status: { in: IMPORT_ANALYSIS_ACTIVE_STATES },
          },
          data: { status: "FAILED", completedAt: now },
        });
        return null;
      }
      const lease = new Date(now.getTime() + IMPORT_ANALYSIS_LEASE_MS);
      const updated = await tx.ioioImportItem.updateMany({
        where: {
          id: item.id,
          organizationId: item.organizationId,
          status: item.status,
          heartbeatAt: item.heartbeatAt,
          operation: { status: { in: IMPORT_ANALYSIS_ACTIVE_STATES } },
        },
        data: {
          status: "EXTRACTING",
          heartbeatAt: lease,
          attempt: { increment: 1 },
        },
      });
      if (!updated.count) return null;
      await tx.ioioWriteOperation.updateMany({
        where: {
          id: item.operationId,
          organizationId: item.organizationId,
          status: { in: IMPORT_ANALYSIS_ACTIVE_STATES },
        },
        data: { status: "EXTRACTING" },
      });
      return {
        operationId: item.operationId,
        organizationId: item.organizationId,
        userId: item.operation.userId,
        heartbeatAt: lease,
        attempt: item.attempt + 1,
        writtenState: item.writtenState as ClaimedImportJob["writtenState"],
      };
    },
    { timeout: 15_000 }
  );
}

export async function processInventoryImportJob(job: ClaimedImportJob) {
  const startedAt = Date.now();
  let lease = job.heartbeatAt;
  let heartbeatPending: Promise<void> | null = null;
  const heartbeat = async () => {
    if (heartbeatPending) return heartbeatPending;
    heartbeatPending = (async () => {
      lease = await setImportAnalysisState({
        operationId: job.operationId,
        organizationId: job.organizationId,
        expectedHeartbeat: lease,
        state: "ANALYZING",
      });
    })().finally(() => {
      heartbeatPending = null;
    });
    return heartbeatPending;
  };
  const interval = setInterval(() => {
    void heartbeat().catch((error) => {
      Logger.warn({
        event: "ioio_inventory_import_heartbeat_failed",
        operationId: job.operationId,
        errorName: error instanceof Error ? error.name : "Unknown",
      });
    });
  }, 20_000);
  interval.unref();

  try {
    const { data, error } = await getSupabaseAdmin()
      .storage.from("files")
      .download(job.writtenState.objectPath);
    if (error || !data)
      throw new Error("The uploaded PDF could not be recovered.");
    const buffer = Buffer.from(await data.arrayBuffer());
    const request = new Request("http://localhost/staff/import", {
      method: "POST",
    });
    const file = new File([buffer], job.writtenState.filename, {
      type: "application/pdf",
    });
    const chunkStore = {
      get: (key: string) =>
        readImportChunkResult({
          operationId: job.operationId,
          organizationId: job.organizationId,
          key,
        }),
      set: async (key: string, proposal: unknown) => {
        await persistImportChunkResult({
          operationId: job.operationId,
          organizationId: job.organizationId,
          key,
          proposal,
          expectedHeartbeat: lease,
        });
      },
    };
    const preparation = await prepareStaffInventoryImport({
      context: { getSession: () => ({ userId: job.userId }) } as never,
      request,
      file,
      onAnalysisState: heartbeat,
      onBeforeProposalPersist: async () => {
        const active = await db.ioioWriteOperation.findFirst({
          where: {
            id: job.operationId,
            organizationId: job.organizationId,
            operationType: IMPORT_ANALYSIS_OPERATION,
            status: { in: IMPORT_ANALYSIS_ACTIVE_STATES },
          },
          select: { id: true },
        });
        if (!active) throw new Error("Import analysis was cancelled.");
      },
      chunkStore,
    });
    await Promise.resolve(heartbeatPending);
    const ready = await finishImportAnalysisJob({
      operationId: job.operationId,
      organizationId: job.organizationId,
      expectedHeartbeat: lease,
      state: "READY",
      proposalOperationId: preparation.proposal.operationId,
    });
    if (ready) {
      const cleanup = await getSupabaseAdmin()
        .storage.from("files")
        .remove([job.writtenState.objectPath]);
      if (cleanup.error)
        Logger.warn({
          event: "ioio_inventory_import_source_cleanup_failed",
          operationId: job.operationId,
          errorName: cleanup.error.name,
        });
    }
    Logger.info({
      event: "ioio_inventory_import_job_completed",
      operationId: job.operationId,
      state: ready ? "READY" : "LEASE_LOST",
      durationMs: Date.now() - startedAt,
      attempt: job.attempt,
    });
  } catch (error) {
    await Promise.resolve(heartbeatPending).catch(() => undefined);
    const failed = await finishImportAnalysisJob({
      operationId: job.operationId,
      organizationId: job.organizationId,
      expectedHeartbeat: lease,
      state: "FAILED",
      errorMessage:
        error instanceof Error ? error.message.slice(0, 500) : "Unknown error",
    }).catch(() => false);
    Logger.warn({
      event: "ioio_inventory_import_job_failed",
      operationId: job.operationId,
      state: failed ? "FAILED" : "LEASE_LOST",
      errorName: error instanceof Error ? error.name : "Unknown",
      attempt: job.attempt,
    });
  } finally {
    clearInterval(interval);
  }
}

declare global {
  var ioioInventoryImportWorker: (() => Promise<void>) | undefined;
}

export function startInventoryImportWorker() {
  if (global.ioioInventoryImportWorker) return;
  const tick = async () => {
    try {
      const job = await claimInventoryImportJob();
      if (job) await processInventoryImportJob(job);
    } catch (error) {
      Logger.error({
        event: "ioio_inventory_import_worker_error",
        errorName: error instanceof Error ? error.name : "Unknown",
      });
    } finally {
      setTimeout(tick, 2_500).unref();
    }
  };
  global.ioioInventoryImportWorker = tick;
  setTimeout(tick, 5_000).unref();
}
