import { randomUUID } from "node:crypto";
import type { ITXClientDenyList } from "@prisma/client/runtime/library";
import { z } from "zod";
import { db } from "~/database/db.server";
import type { ExtendedPrismaClient } from "~/database/db.server";
import { getAssetImageProxyUrl } from "~/modules/asset/image-proxy.server";
import { Logger } from "~/utils/logger";
import { imageAttributionSchema } from "./bulk-image-attribution.server";
import { productReferencesSchema } from "./bulk-image-claude.server";
import { listMissingProductImages } from "./bulk-image-inventory.server";

import {
  imageActivitySchema,
  imageFailureReason,
  PRODUCT_IMAGE_BUDGET_MS,
  savedImageSchema,
} from "./bulk-image-progress.server";
import type { ImageActivity } from "./bulk-image-progress.server";

export const BULK_IMAGE_OPERATION = "BULK_PRODUCT_IMAGES";
export const BULK_IMAGE_JOB = "PRODUCT_IMAGE_DISCOVERY";
export const ACTIVE = "RUNNING";
export const MAX_ATTEMPTS = 3;
export const WAITING_OPENVERSE = "WAITING_OPENVERSE";
const OUTSTANDING = ["PENDING", "IN_FLIGHT", WAITING_OPENVERSE];
const NEGATIVE_CACHE_MS = 14 * 24 * 60 * 60 * 1000;

type Transaction = Omit<ExtendedPrismaClient, ITXClientDenyList>;

export async function lockImageRun(tx: Transaction, organizationId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${
    "ioio-image-run:" + organizationId
  }))`;
}

export async function startBulkImageRun(
  organizationId: string,
  userId: string
) {
  const groups = await listMissingProductImages(organizationId);
  if (!groups.length) return;
  await db.$transaction(
    async (tx) => {
      await lockImageRun(tx, organizationId);
      const active = await tx.ioioWriteOperation.findFirst({
        where: {
          organizationId,
          operationType: BULK_IMAGE_OPERATION,
          status: ACTIVE,
        },
        select: { id: true },
      });
      if (active) return;

      const id = randomUUID();
      const cache = await tx.ioioImportItem.findMany({
        where: {
          organizationId,
          kind: BULK_IMAGE_JOB,
          identityKey: { in: groups.map((group) => group.key) },
          status: "UNRESOLVED",
          OR: [
            {
              errorCode: {
                in: [
                  "NO_PERMITTED_MATCH",
                  "NO_PRODUCT_IDENTITY",
                  "IMAGE_IDENTITY_UNCERTAIN",
                  "IMAGE_REUSE_UNCONFIRMED",
                ],
              },
              updatedAt: { gte: new Date(Date.now() - NEGATIVE_CACHE_MS) },
            },
            {
              errorCode: {
                in: [
                  "PRODUCT_TIME_LIMIT",
                  "PROVIDER_QUOTA",
                  "IMAGE_VALIDATION_FAILED",
                ],
              },
              updatedAt: { gte: new Date(Date.now() - 24 * 60 * 60_000) },
            },
          ],
          ...(global.ioioBulkImageClaudeProfile
            ? {
                writtenState: {
                  path: ["claudeProfile"],
                  equals: global.ioioBulkImageClaudeProfile,
                },
              }
            : {}),
        },
        orderBy: { updatedAt: "asc" },
        select: { identityKey: true, errorCode: true },
      });
      const negative = new Map(
        cache.map((entry) => [entry.identityKey, entry.errorCode])
      );
      await tx.ioioWriteOperation.create({
        data: {
          id,
          userId,
          organizationId,
          operationType: BULK_IMAGE_OPERATION,
          source: "IOIO_STAFF",
          status: ACTIVE,
          idempotencyKey: id,
          reportType: BULK_IMAGE_OPERATION,
          description: "",
        },
      });
      await tx.ioioImportItem.createMany({
        data: groups.map(({ key, ...group }) => {
          const cached = !group.donors.length && negative.get(key);
          return {
            organizationId,
            operationId: id,
            rowKey: key,
            identityKey: key,
            kind: BULK_IMAGE_JOB,
            idempotencyKey: id + ":" + key,
            expectedPrior: group,
            status: cached ? "CACHED_MISS" : "PENDING",
            errorCode: cached || null,
          };
        }),
      });
    },
    { timeout: 15_000 }
  );
}

export async function cancelBulkImageRun(
  organizationId: string,
  runId: string
) {
  await db.$transaction(async (tx) => {
    await lockImageRun(tx, organizationId);
    const cancelled = await tx.ioioWriteOperation.updateMany({
      where: {
        id: runId,
        organizationId,
        operationType: BULK_IMAGE_OPERATION,
        status: ACTIVE,
      },
      data: { status: "CANCELLED", completedAt: new Date() },
    });
    if (!cancelled.count) return;
    // Keep progress and provenance while discarding transient image bytes.
    // The active lease stays in place until the in-flight worker yields.
    await tx.$executeRaw`
      UPDATE "IoioImportItem"
      SET "status" = CASE WHEN "status" = 'IN_FLIGHT' THEN "status" ELSE 'CANCELLED' END,
          "writtenState" = "writtenState" - 'bytes'
      WHERE "operationId" = ${runId} AND "organizationId" = ${organizationId}
        AND "kind" = ${BULK_IMAGE_JOB} AND "status" IN ('PENDING','IN_FLIGHT', ${WAITING_OPENVERSE})
    `;
  });
}

export async function readBulkImageStatus(
  organizationId: string,
  showMissing: boolean,
  { summary = false }: { summary?: boolean } = {}
) {
  const run = await db.ioioWriteOperation.findFirst({
    where: { organizationId, operationType: BULK_IMAGE_OPERATION },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, status: true },
  });
  const [counts, missing, details] = await Promise.all([
    run
      ? db.$queryRaw<{ status: string; count: number; saved: number }[]>`
          SELECT status, count(*)::int AS count,
            sum(CASE WHEN jsonb_typeof("writtenState"->'saved') = 'array'
              THEN jsonb_array_length("writtenState"->'saved') ELSE 0 END)::int AS saved
          FROM "IoioImportItem"
          WHERE "organizationId" = ${organizationId} AND "operationId" = ${run.id}
            AND "kind" = ${BULK_IMAGE_JOB}
          GROUP BY status
        `
      : [],
    showMissing || (!summary && run?.status !== ACTIVE)
      ? listMissingProductImages(organizationId)
      : null,
    !summary && run
      ? readBulkImageDetails(organizationId, run.id, run.status === ACTIVE)
      : null,
  ]);
  const references =
    showMissing && missing?.length
      ? await readProductReferences(
          organizationId,
          missing.map((group) => group.key)
        )
      : new Map<string, string>();
  const count = (status: string) =>
    counts.find((row) => row.status === status)?.count ?? 0;
  const total = counts.reduce((sum, row) => sum + row.count, 0);
  const outstanding = OUTSTANDING.reduce(
    (sum, status) => sum + count(status),
    0
  );
  const completed = total - outstanding - count("CANCELLED");
  return {
    run,
    missingCount:
      missing?.length ?? total - count("MATCHED") - count("ALREADY_PRESENT"),
    total,
    completed,
    savedImages: counts.reduce((sum, row) => sum + row.saved, 0),
    matched: count("MATCHED"),
    alreadyPresent: count("ALREADY_PRESENT"),
    unresolved: count("UNRESOLVED") + count("CACHED_MISS"),
    remaining: run?.status === ACTIVE ? outstanding : 0,
    stopped:
      count("CANCELLED") + (run?.status === "CANCELLED" ? outstanding : 0),
    details,
    missingProducts:
      showMissing && missing
        ? missing
            .map((group) => ({
              key: group.key,
              title: group.evidence.title,
              assetId: group.targets[0].reviewAssetId,
              referenceUrl: references.get(group.key),
            }))
            .sort((left, right) => left.title.localeCompare(right.title))
        : null,
  };
}

async function readBulkImageDetails(
  organizationId: string,
  operationId: string,
  active: boolean
) {
  type Detail = {
    id: string;
    title: string;
    activity: unknown;
    saved: unknown;
    errorCode: string | null;
  };
  const [working, successes, failures] = await Promise.all([
    active
      ? db.$queryRaw<Detail[]>`
      SELECT id, "expectedPrior"->'evidence'->>'title' AS title, "writtenState"->'activity' AS activity
      FROM "IoioImportItem"
      WHERE "organizationId" = ${organizationId} AND "operationId" = ${operationId}
        AND "kind" = ${BULK_IMAGE_JOB} AND status = 'IN_FLIGHT' AND "heartbeatAt" > now()
      ORDER BY "updatedAt" DESC LIMIT 3
    `
      : [],
    db.$queryRaw<Detail[]>`
      SELECT id, "expectedPrior"->'evidence'->>'title' AS title, "writtenState"->'saved'->-1 AS saved
      FROM "IoioImportItem"
      WHERE "organizationId" = ${organizationId} AND "operationId" = ${operationId}
        AND "kind" = ${BULK_IMAGE_JOB} AND "writtenState"->'saved'->-1 IS NOT NULL
      ORDER BY "writtenState"->>'lastSavedAt' DESC NULLS LAST, "updatedAt" DESC LIMIT 4
    `,
    db.$queryRaw<Detail[]>`
      SELECT id, "expectedPrior"->'evidence'->>'title' AS title, "errorCode"
      FROM "IoioImportItem"
      WHERE "organizationId" = ${organizationId} AND "operationId" = ${operationId}
        AND "kind" = ${BULK_IMAGE_JOB} AND status IN ('UNRESOLVED', 'CACHED_MISS')
      ORDER BY "updatedAt" DESC LIMIT 4
    `,
  ]);
  return {
    working: working.map(({ id, title, activity }) => ({
      id,
      title,
      activity: imageActivitySchema.safeParse(activity).data ?? null,
    })),
    successes: successes.flatMap(({ id, title, saved }) => {
      const match = savedImageSchema.safeParse(saved);
      const image = match.data;
      if (!image?.assetId || !image.thumbnailPath || !image.variant) return [];
      return [
        {
          id,
          title,
          assetId: image.assetId,
          thumbnail: getAssetImageProxyUrl(
            image.assetId,
            image.variant,
            image.thumbnailPath
          ),
        },
      ];
    }),
    failures: failures.map(({ id, title, errorCode }) => ({
      id,
      title,
      reason: imageFailureReason(errorCode),
    })),
  };
}

async function readProductReferences(organizationId: string, keys: string[]) {
  const rows = await db.$queryRaw<
    { identityKey: string; references: unknown }[]
  >`
    SELECT DISTINCT ON ("identityKey") "identityKey", "writtenState"->'references' AS "references"
    FROM "IoioImportItem"
    WHERE "organizationId" = ${organizationId} AND "kind" = ${BULK_IMAGE_JOB}
      AND "identityKey" = ANY(${keys}::text[])
      AND jsonb_typeof("writtenState"->'references') = 'array'
      AND "writtenState"->'references' <> '[]'::jsonb
    ORDER BY "identityKey", "updatedAt" DESC, "id" DESC
  `;
  return new Map(
    rows.flatMap(({ identityKey, references }) => {
      const parsed = productReferencesSchema.safeParse(references);
      return parsed.success && parsed.data[0]
        ? [[identityKey, parsed.data[0]]]
        : [];
    })
  );
}

export const checkpointSchema = z.object({
  stage: z
    .enum(["provided", "commons", "claude", "openverse", "store"])
    .default("provided"),
  source: z
    .object({
      name: z.string(),
      url: z.string().optional(),
      termsUrl: z.string().optional(),
      identityUrl: z.string().optional(),
      imageUrl: z.string().optional(),
      attribution: imageAttributionSchema.optional(),
      license: z.string().optional(),
      donorPath: z.string().optional(),
      donorId: z.string().optional(),
    })
    .optional(),
  references: productReferencesSchema.optional(),
  claudeProfile: z.string().optional(),
  bytes: z.string().optional(),
  saved: z.array(savedImageSchema).default([]),
  deadlineAt: z.number().optional(),
  lastSavedAt: z.number().optional(),
  activity: imageActivitySchema.optional(),
  missReason: z.string().optional(),
  hadSourceError: z.boolean().default(false),
});

const OPENVERSE_SLOT = "ioio-bulk-image:openverse";
const OPENVERSE_INTERVAL_MS = 8 * 60_000;

/** Reserve anonymous Openverse quota across all workspaces and server processes. */
export function reserveOpenverseSlot(organizationId: string, userId: string) {
  return reserveDiscoverySlot(
    organizationId,
    userId,
    OPENVERSE_SLOT,
    OPENVERSE_INTERVAL_MS
  );
}

export function reserveClaudeSlot(organizationId: string, userId: string) {
  return reserveDiscoverySlot(organizationId, userId, CLAUDE_SLOT, 60_000);
}

const CLAUDE_SLOT = "ioio-bulk-image:claude";

export async function deferClaudeSlot(availableAt: Date) {
  await db.ioioRateLimitBucket.updateMany({
    where: { key: CLAUDE_SLOT, windowStartedAt: { lt: availableAt } },
    data: { windowStartedAt: availableAt },
  });
}

async function reserveDiscoverySlot(
  organizationId: string,
  userId: string,
  key: string,
  interval: number
) {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
    const now = new Date();
    const bucket = await tx.ioioRateLimitBucket.findUnique({
      where: { key },
    });
    if (bucket && bucket.windowStartedAt > now) return bucket.windowStartedAt;
    const windowStartedAt = new Date(now.getTime() + interval);
    await tx.ioioRateLimitBucket.upsert({
      where: { key },
      create: {
        key,
        operationType: BULK_IMAGE_OPERATION,
        organizationId,
        userId,
        windowStartedAt,
      },
      update: { windowStartedAt, organizationId, userId },
    });
    return null;
  });
}

/** An expiring lease serializes work across server processes. */
export async function claimBulkImageJob() {
  const active = await db.ioioWriteOperation.findFirst({
    where: { operationType: BULK_IMAGE_OPERATION, status: ACTIVE },
    select: { id: true },
  });
  if (!active) return null;
  return db.$transaction(
    async (tx) => {
      const [lock] = await tx.$queryRaw<{ locked: boolean }[]>`
      SELECT pg_try_advisory_xact_lock(hashtext('ioio-bulk-image-worker')) AS locked
    `;
      if (!lock?.locked) return null;
      const now = new Date();
      const live = await tx.ioioImportItem.findFirst({
        where: {
          kind: BULK_IMAGE_JOB,
          status: "IN_FLIGHT",
          heartbeatAt: { gt: now },
        },
        select: { id: true },
      });
      if (live) return null;

      // Finalize completed batches after the final child write or after restart.
      await tx.ioioWriteOperation.updateMany({
        where: {
          operationType: BULK_IMAGE_OPERATION,
          status: ACTIVE,
          importItems: { none: { status: { in: OUTSTANDING } } },
        },
        data: { status: "COMPLETED", completedAt: now },
      });

      const ready = {
        where: {
          kind: BULK_IMAGE_JOB,
          operation: { operationType: BULK_IMAGE_OPERATION, status: ACTIVE },
          status: { in: OUTSTANDING },
          OR: [
            { heartbeatAt: null },
            { heartbeatAt: { lte: now } },
            {
              status: { not: "IN_FLIGHT" },
              writtenState: { path: ["deadlineAt"], lte: now.getTime() },
            },
          ],
        },
        orderBy: [{ updatedAt: "asc" as const }, { id: "asc" as const }],
        include: { operation: { select: { userId: true as const } } },
      };
      // Persisted, verified bytes take priority over new discovery work.
      const job =
        (await tx.ioioImportItem.findFirst({
          ...ready,
          where: {
            ...ready.where,
            writtenState: { path: ["stage"], equals: "store" },
          },
        })) ?? (await tx.ioioImportItem.findFirst(ready));
      if (!job) return null;
      const checkpoint = checkpointSchema.parse(job.writtenState ?? {});
      checkpoint.deadlineAt ??= now.getTime() + PRODUCT_IMAGE_BUDGET_MS;
      delete checkpoint.activity;
      const lease = new Date(now.getTime() + 90_000);
      const updated = await tx.ioioImportItem.updateMany({
        where: {
          id: job.id,
          organizationId: job.organizationId,
          status: job.status,
          heartbeatAt: job.heartbeatAt,
        },
        data: {
          status: "IN_FLIGHT",
          heartbeatAt: lease,
          writtenState: checkpoint,
          attempt: { increment: 1 },
        },
      });
      if (!updated.count) return null;
      return {
        ...job,
        writtenState: checkpoint,
        heartbeatAt: lease,
        attempt: job.attempt + 1,
      };
    },
    { timeout: 15_000 }
  );
}

export type BulkImageJob = NonNullable<
  Awaited<ReturnType<typeof claimBulkImageJob>>
>;
export type Checkpoint = z.infer<typeof checkpointSchema>;

export function jobLease(job: BulkImageJob) {
  return {
    id: job.id,
    organizationId: job.organizationId,
    operationId: job.operationId,
    status: "IN_FLIGHT",
    heartbeatAt: job.heartbeatAt,
  };
}

export async function recordBulkImageActivity(
  job: BulkImageJob,
  activity: ImageActivity
) {
  return db.$executeRaw`
    UPDATE "IoioImportItem" item
    SET "writtenState" = COALESCE(item."writtenState", '{}'::jsonb) ||
      jsonb_build_object('activity', ${JSON.stringify(activity)}::jsonb)
    FROM "IoioWriteOperation" run
    WHERE item.id = ${job.id} AND item."organizationId" = ${job.organizationId}
      AND item."operationId" = ${job.operationId} AND item.status = 'IN_FLIGHT'
      AND item."heartbeatAt" = ${job.heartbeatAt}
      AND run.id = item."operationId" AND run."organizationId" = item."organizationId"
      AND run.status = ${ACTIVE}
  `;
}

export async function checkpointJob(
  job: BulkImageJob,
  checkpoint: Checkpoint,
  {
    status = "PENDING",
    availableAt = new Date(Date.now() + 2_500),
    attempt = 0,
    errorCode = null,
  }: {
    status?: string;
    availableAt?: Date | null;
    attempt?: number;
    errorCode?: string | null;
  } = {}
) {
  await db.ioioImportItem.updateMany({
    where: {
      ...jobLease(job),
      ...(status === "CANCELLED" ? {} : { operation: { status: ACTIVE } }),
    },
    data: {
      status,
      writtenState: checkpoint,
      heartbeatAt: availableAt,
      attempt,
      errorCode,
    },
  });
}

declare global {
  var ioioBulkImageWorker: ((job: BulkImageJob) => Promise<void>) | undefined;
  var ioioBulkImageClaudeProfile: string | undefined;
}

export function startBulkImageWorker(
  processJob: (job: BulkImageJob) => Promise<void>,
  claudeProfile?: string
) {
  global.ioioBulkImageClaudeProfile = claudeProfile;
  const registered = Boolean(global.ioioBulkImageWorker);
  global.ioioBulkImageWorker = processJob;
  if (registered) return;

  const tick = async () => {
    let interval = 5_000;
    try {
      const job = await claimBulkImageJob();
      if (job) {
        interval = job.writtenState.stage === "store" ? 350 : 2_500;
        try {
          await global.ioioBulkImageWorker?.(job);
        } finally {
          await db.ioioImportItem.updateMany({
            where: { ...jobLease(job), operation: { status: "CANCELLED" } },
            data: { status: "CANCELLED", heartbeatAt: null },
          });
        }
      }
    } catch (error) {
      Logger.error({ message: "Bulk product image worker failed", error });
    } finally {
      setTimeout(tick, interval).unref();
    }
  };
  setTimeout(tick, 5_000).unref();
}
