import { Readable } from "node:stream";
import { db } from "~/database/db.server";
import { getSupabaseAdmin } from "~/integrations/supabase/client";
import { ASSET_MAX_IMAGE_UPLOAD_SIZE } from "~/utils/constants";
import {
  getPublicFileURL,
  removeStorageImageObject,
  uploadFile,
} from "~/utils/storage.server";
import {
  claudeDiscoveryInput,
  discoverClaudeProductImage,
} from "./bulk-image-claude.server";
import type { AuthorizedBulkClaudeDiscovery } from "./bulk-image-claude.server";
import {
  discoverBulkProductImage,
  hasSearchableIdentity,
  isRetryableImageLookup,
} from "./bulk-image-discovery.server";
import {
  missingAssetImage,
  missingModelImage,
  productGroupSchema,
} from "./bulk-image-inventory.server";
import type { ProductGroup } from "./bulk-image-inventory.server";
import {
  PRODUCT_IMAGE_BUDGET_MS,
  PRODUCT_IMAGE_STAGE_MS,
} from "./bulk-image-progress.server";
import type { ImageActivity, ImagePhase } from "./bulk-image-progress.server";
import {
  ACTIVE,
  BULK_IMAGE_OPERATION,
  checkpointJob,
  checkpointSchema,
  deferClaudeSlot,
  jobLease,
  lockImageRun,
  MAX_ATTEMPTS,
  recordBulkImageActivity,
  reserveClaudeSlot,
  reserveOpenverseSlot,
  WAITING_OPENVERSE,
} from "./bulk-image-queue.server";
import type { BulkImageJob, Checkpoint } from "./bulk-image-queue.server";
import { processStaffImportImageUpload } from "./product-enrichment.server";

async function reuseWorkspaceImage(
  job: BulkImageJob,
  group: ProductGroup,
  signal: AbortSignal,
  report: (
    phase: ImagePhase,
    provider?: ImageActivity["provider"]
  ) => Promise<void>
) {
  const { organizationId } = job;
  for (const donor of group.donors.slice(0, 3)) {
    const current =
      donor.bucket === "files"
        ? await db.assetModel.findFirst({
            where: {
              id: donor.id,
              organizationId,
              imageStoragePath: donor.path,
            },
            select: { id: true },
          })
        : await db.asset.findFirst({
            where: {
              id: donor.id,
              organizationId,
              mainImageStoragePath: donor.path,
            },
            select: { id: true },
          });
    if (!current) continue;
    await report("downloading", "workspace");
    const { data: image, error } = await getSupabaseAdmin()
      .storage.from(donor.bucket)
      .download(donor.path, undefined, { signal });
    if (error || !image || image.size > ASSET_MAX_IMAGE_UPLOAD_SIZE) continue;
    await report("validating", "workspace");
    try {
      const processed = await processStaffImportImageUpload(
        Buffer.from(await image.arrayBuffer()),
        image.type
      );
      if (processed.dataBase64)
        return {
          bytes: processed.dataBase64,
          source: {
            name: "Existing workspace image",
            donorId: donor.id,
            donorPath: donor.path,
          },
        };
    } catch {
      // Older workspace images can have incompatible formats.
    }
  }
  return null;
}

function activeRun(job: BulkImageJob) {
  return {
    id: job.operationId,
    organizationId: job.organizationId,
    operationType: BULK_IMAGE_OPERATION,
    status: ACTIVE,
  };
}

function canStillRun(job: BulkImageJob) {
  return db.userOrganization.findFirst({
    where: {
      organizationId: job.organizationId,
      userId: job.operation.userId,
      user: { deletedAt: null },
      organization: { type: "TEAM", workspaceDisabled: false },
      roles: { hasSome: ["OWNER", "ADMIN"] },
    },
    select: { id: true },
  });
}

async function storeNextImage(
  job: BulkImageJob,
  group: ProductGroup,
  checkpoint: Checkpoint,
  signal: AbortSignal
) {
  signal.throwIfAborted();
  const target = group.targets.shift();
  if (!target || !checkpoint.bytes)
    throw new Error("Missing image checkpoint.");

  const { organizationId } = job;
  const isModel = target.kind === "model";
  const assetWhere = {
    id: target.id,
    organizationId,
    title: target.title,
    assetModelId: null,
    ...missingAssetImage,
  };
  const modelWhere = {
    id: target.id,
    organizationId,
    name: target.title,
    ...missingModelImage,
  };
  const current = isModel
    ? await db.assetModel.findFirst({ where: modelWhere, select: { id: true } })
    : await db.asset.findFirst({ where: assetWhere, select: { userId: true } });

  let paths: { originalPath: string; thumbnailPath: string } | undefined;
  const bucketName = isModel ? "files" : "assets";
  if (current) {
    signal.throwIfAborted();
    // Each lease owns its uploads. A timed-out worker can finish after a retry
    // has attached its images, so cleanup must never touch another lease's files.
    const uploadId = `${job.id}-${job.heartbeatAt.getTime()}`;
    const filename = isModel
      ? `${organizationId}/asset-models/${target.id}/${uploadId}.webp`
      : `${"userId" in current ? current.userId : job.operation.userId}/${
          target.id
        }/main-image-${uploadId}.webp`;
    const uploaded = await uploadFile(
      Readable.from([Buffer.from(checkpoint.bytes, "base64")]),
      {
        filename,
        bucketName,
        contentType: "image/webp",
        resizeOptions: { width: 640, withoutEnlargement: true },
        generateThumbnail: true,
        ...(checkpoint.source?.attribution
          ? { thumbnailFit: "contain" as const }
          : {}),
        ...(checkpoint.source?.attribution || checkpoint.source?.termsUrl
          ? {
              metadata: {
                ...(checkpoint.source.attribution
                  ? { attribution: checkpoint.source.attribution }
                  : {}),
                ...(checkpoint.source.termsUrl
                  ? {
                      source: {
                        name: checkpoint.source.name,
                        url: checkpoint.source.url,
                        ...(checkpoint.source.imageUrl
                          ? { imageUrl: checkpoint.source.imageUrl }
                          : {}),
                        license: checkpoint.source.license,
                        termsUrl: checkpoint.source.termsUrl,
                      },
                    }
                  : {}),
              },
            }
          : {}),
        maxProcessedBytes: 2 * 1024 * 1024,
      }
    );
    if (typeof uploaded === "string")
      throw new Error("Image thumbnail was not stored.");
    paths = uploaded;
  }

  const attached = await db.$transaction(async (tx) => {
    await lockImageRun(tx, organizationId);
    const [run, lease, archived] = await Promise.all([
      tx.ioioWriteOperation.findFirst({
        where: activeRun(job),
        select: { id: true },
      }),
      tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "IoioImportItem"
        WHERE id = ${job.id} AND "organizationId" = ${organizationId}
          AND "operationId" = ${job.operationId} AND status = 'IN_FLIGHT'
          AND "heartbeatAt" = ${job.heartbeatAt}
        FOR UPDATE
      `,
      tx.ioioArchivedItem.findFirst({
        where: {
          organizationId,
          itemType: "ASSET",
          itemId: target.reviewAssetId,
          restoredAt: null,
        },
        select: { id: true },
      }),
    ]);
    if (!lease.length || signal.aborted) return null;

    let saved = false;
    if (run && !archived && paths && !signal.aborted) {
      const { originalPath, thumbnailPath } = paths;
      const updated = isModel
        ? await tx.assetModel.updateMany({
            where: {
              ...modelWhere,
              assets: {
                some: {
                  id: target.reviewAssetId,
                  organizationId,
                  ...missingAssetImage,
                },
              },
            },
            data: {
              image: getPublicFileURL({ bucketName, filename: originalPath }),
              thumbnailImage: getPublicFileURL({
                bucketName,
                filename: thumbnailPath,
              }),
              imageStoragePath: originalPath,
              thumbnailImageStoragePath: thumbnailPath,
            },
          })
        : await tx.asset.updateMany({
            where: assetWhere,
            data: {
              mainImageStoragePath: originalPath,
              thumbnailImageStoragePath: thumbnailPath,
              mainImageExpiration: null,
            },
          });
      saved = updated.count === 1;
    }

    const remaining = !!run && group.targets.length > 0;
    const { bytes, activity: _activity, ...metadata } = checkpoint;
    const savedObjects =
      saved && paths
        ? [
            ...metadata.saved,
            {
              id: target.id,
              path: paths.originalPath,
              assetId: target.reviewAssetId,
              thumbnailPath: paths.thumbnailPath,
              variant: isModel ? "model-thumbnail" : "thumbnail",
            },
          ]
        : metadata.saved;
    await tx.ioioImportItem.updateMany({
      where: jobLease(job),
      data: {
        status: remaining
          ? "PENDING"
          : !run
          ? "CANCELLED"
          : savedObjects.length > 0
          ? "MATCHED"
          : "ALREADY_PRESENT",
        attempt: 0,
        heartbeatAt: remaining ? new Date() : null,
        writtenState: {
          ...metadata,
          saved: savedObjects,
          ...(saved ? { lastSavedAt: Date.now() } : {}),
          ...(remaining && bytes ? { bytes } : {}),
        },
        expectedPrior: group,
      },
    });
    return saved;
  });

  if (!attached && paths) {
    await Promise.allSettled(
      Object.values(paths).map((objectPath) =>
        removeStorageImageObject({ bucketName, objectPath })
      )
    );
  }
}

async function finishUnresolved(
  job: BulkImageJob,
  checkpoint: Checkpoint,
  errorCode: string
) {
  const { bytes: _bytes, activity: _activity, ...metadata } = checkpoint;
  await checkpointJob(job, metadata, {
    status: "UNRESOLVED",
    errorCode,
    availableAt: null,
  });
}

export async function processBulkImageJob(
  job: BulkImageJob,
  approvedClaude?: AuthorizedBulkClaudeDiscovery
) {
  const checkpoint = checkpointSchema.parse(job.writtenState ?? {});
  checkpoint.deadlineAt ??= Date.now() + PRODUCT_IMAGE_BUDGET_MS;
  const budget = Math.min(
    PRODUCT_IMAGE_STAGE_MS,
    checkpoint.deadlineAt - Date.now()
  );
  if (budget <= 0) {
    await finishUnresolved(job, checkpoint, "PRODUCT_TIME_LIMIT");
    return;
  }

  const controller = new AbortController();
  let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<boolean>((resolve) => {
    deadlineTimer = setTimeout(() => {
      controller.abort();
      resolve(true);
    }, budget);
  });
  try {
    const timedOut = await Promise.race([
      processProduct(job, checkpoint, controller.signal, approvedClaude).then(
        () => controller.signal.aborted
      ),
      expired,
    ]);
    if (timedOut) await finishUnresolved(job, checkpoint, "PRODUCT_TIME_LIMIT");
  } finally {
    clearTimeout(deadlineTimer);
  }
}

async function processProduct(
  job: BulkImageJob,
  checkpoint: Checkpoint,
  signal: AbortSignal,
  approvedClaude?: AuthorizedBulkClaudeDiscovery
) {
  const claude =
    approvedClaude?.authorization.unattendedSearchApproved &&
    approvedClaude.authorization.additionalChargesDisabled
      ? approvedClaude
      : undefined;
  const group = productGroupSchema.parse(job.expectedPrior);
  const { stage } = checkpoint;
  const deadlineAt = checkpoint.deadlineAt ?? Date.now();
  const [run, authorized] = await Promise.all([
    db.ioioWriteOperation.findFirst({
      where: activeRun(job),
      select: { id: true },
    }),
    canStillRun(job),
  ]);
  if (signal.aborted) return;
  if (!run) {
    const { bytes: _bytes, activity: _activity, ...metadata } = checkpoint;
    await checkpointJob(job, metadata, {
      status: "CANCELLED",
      availableAt: null,
    });
    return;
  }
  if (!authorized) {
    await finishUnresolved(job, checkpoint, "ACCESS_CHANGED");
    return;
  }

  let lastActivity: ImageActivity | undefined;
  const provider: ImageActivity["provider"] =
    stage === "provided" ? "catalogues" : stage === "store" ? undefined : stage;
  const report = async (
    phase: ImagePhase,
    source: ImageActivity["provider"] = provider
  ) => {
    signal.throwIfAborted();
    if (lastActivity?.phase === phase && lastActivity.provider === source)
      return;
    const activity = { phase, provider: source };
    if (!(await recordBulkImageActivity(job, activity)))
      throw new Error("Image job lease ended.");
    lastActivity = activity;
  };

  try {
    if (stage === "store") {
      await report("saving");
      await storeNextImage(job, group, checkpoint, signal);
      return;
    }

    if (stage === "openverse" && hasSearchableIdentity(group.evidence)) {
      const availableAt = await reserveOpenverseSlot(
        job.organizationId,
        job.operation.userId
      );
      if (availableAt) {
        if (availableAt.getTime() >= deadlineAt) {
          await finishUnresolved(job, checkpoint, "PROVIDER_QUOTA");
        } else {
          await checkpointJob(job, checkpoint, {
            status: WAITING_OPENVERSE,
            availableAt,
            attempt: job.attempt - 1,
          });
        }
        return;
      }
    }

    let skipClaude = false;
    if (stage === "claude" && claude) {
      const availableAt = await reserveClaudeSlot(
        job.organizationId,
        job.operation.userId
      );
      if (availableAt && availableAt.getTime() < deadlineAt) {
        await checkpointJob(job, checkpoint, {
          availableAt,
          attempt: job.attempt - 1,
        });
        return;
      }
      skipClaude = Boolean(availableAt);
      if (skipClaude) checkpoint.missReason ??= "PROVIDER_QUOTA";
    }

    const local =
      stage === "provided" && group.donors.length
        ? await reuseWorkspaceImage(job, group, signal, report)
        : null;
    if (!local && (stage !== "claude" || (claude && !skipClaude)))
      await report("searching");
    const assisted =
      stage === "claude" && claude && !skipClaude
        ? await discoverClaudeProductImage(group.evidence, claude, {
            signal,
            onPhase: report,
            canContinue: async () =>
              !signal.aborted &&
              Boolean(
                await db.ioioWriteOperation.findFirst({
                  where: activeRun(job),
                  select: { id: true },
                })
              ),
          })
        : null;
    if (signal.aborted) return;
    if (assisted) {
      checkpoint.claudeProfile = claude?.profile;
      checkpoint.references = [
        ...new Set([...(checkpoint.references ?? []), ...assisted.references]),
      ].slice(0, 2);
      if (assisted.retryAfterMs) {
        const availableAt = new Date(Date.now() + assisted.retryAfterMs);
        await deferClaudeSlot(availableAt);
        if (job.attempt < MAX_ATTEMPTS && availableAt.getTime() < deadlineAt) {
          await checkpointJob(job, checkpoint, {
            availableAt,
            attempt: job.attempt,
          });
          return;
        }
        checkpoint.missReason ??= "PROVIDER_QUOTA";
      }
      checkpoint.hadSourceError ||= assisted.sourceUnavailable;
    }
    const match =
      stage === "claude"
        ? assisted?.match
        : local
        ? null
        : await discoverBulkProductImage(group.evidence, stage, {
            signal,
            onPhase: report,
            onEvent: (event) => {
              if (event === "licensing-rejected")
                checkpoint.missReason = "IMAGE_REUSE_UNCONFIRMED";
              else if (event === "identity-rejected")
                checkpoint.missReason ??= "IMAGE_IDENTITY_UNCERTAIN";
              else if (
                event === "download-failed" ||
                event === "processing-failed"
              )
                checkpoint.missReason = "IMAGE_VALIDATION_FAILED";
            },
          });
    if (signal.aborted) return;
    if (local || match?.dataBase64) {
      const image = local ?? {
        bytes: match?.dataBase64,
        source: {
          name: match?.sourceName ?? "Product image",
          ...(match?.sourceUrl ? { url: match.sourceUrl } : {}),
          ...(match?.license ? { license: match.license } : {}),
          ...(match?.attribution ? { attribution: match.attribution } : {}),
          ...(match?.identityUrl ? { identityUrl: match.identityUrl } : {}),
          ...(match?.imageUrl ? { imageUrl: match.imageUrl } : {}),
          ...(match && "termsUrl" in match && match.termsUrl
            ? { termsUrl: match.termsUrl }
            : {}),
        },
      };
      // Persist the accepted bytes before the upload so a restart resumes saving.
      await checkpointJob(
        job,
        { ...checkpoint, ...image, stage: "store" },
        { availableAt: new Date() }
      );
      return;
    }
  } catch (error) {
    if (signal.aborted) return;
    const availableAt = new Date(Date.now() + 15_000 * 3 ** (job.attempt - 1));
    if (
      job.attempt < MAX_ATTEMPTS &&
      availableAt.getTime() < deadlineAt &&
      (stage === "store" || isRetryableImageLookup(error))
    ) {
      await checkpointJob(job, checkpoint, {
        availableAt,
        attempt: job.attempt,
        ...(stage === "openverse" ? { status: WAITING_OPENVERSE } : {}),
      });
      return;
    }
    checkpoint.hadSourceError = true;
  }
  if (signal.aborted) return;

  if (stage === "provided" && hasSearchableIdentity(group.evidence)) {
    await checkpointJob(job, { ...checkpoint, stage: "commons" });
  } else if (
    stage === "commons" &&
    claude &&
    claudeDiscoveryInput(group.evidence)
  ) {
    await checkpointJob(job, { ...checkpoint, stage: "claude" });
  } else if (stage === "commons" || stage === "claude") {
    await checkpointJob(
      job,
      { ...checkpoint, stage: "openverse" },
      { status: WAITING_OPENVERSE }
    );
  } else {
    await finishUnresolved(
      job,
      checkpoint,
      checkpoint.missReason ??
        (checkpoint.hadSourceError
          ? "SOURCE_OR_STORAGE_UNAVAILABLE"
          : hasSearchableIdentity(group.evidence)
          ? "NO_PERMITTED_MATCH"
          : "NO_PRODUCT_IDENTITY")
    );
  }
}
