import { afterEach, expect, it, vi } from "vitest";
import { PRODUCT_IMAGE_STAGE_MS } from "./bulk-image-progress.server";
import type { BulkImageJob } from "./bulk-image-queue.server";
import { processBulkImageJob } from "./bulk-image-worker.server";

const database = vi.hoisted(() => ({
  $executeRaw: vi.fn(),
  $queryRaw: vi.fn(),
  $transaction: vi.fn(),
  asset: { findFirst: vi.fn(), updateMany: vi.fn() },
  ioioArchivedItem: { findFirst: vi.fn() },
  ioioImportItem: { updateMany: vi.fn() },
  ioioWriteOperation: { findFirst: vi.fn() },
  userOrganization: { findFirst: vi.fn() },
}));
const storage = vi.hoisted(() => ({
  uploadFile: vi.fn(),
  removeStorageImageObject: vi.fn(),
}));

// why: drive the real worker through lease timing without changing local inventory.
vi.mock("~/database/db.server", () => ({ db: database }));

// why: simulate a Storage request that finishes after the worker's deadline.
vi.mock("~/utils/storage.server", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ...storage,
}));

function job(heartbeatAt: Date) {
  return {
    id: "image-job",
    operationId: "image-run",
    organizationId: "lab",
    operation: { userId: "staff" },
    attempt: 1,
    heartbeatAt,
    expectedPrior: {
      evidence: { title: "Test meter" },
      donors: [],
      targets: [
        {
          id: "meter",
          kind: "asset",
          title: "Test meter",
          reviewAssetId: "meter",
        },
      ],
    },
    writtenState: {
      stage: "store",
      bytes: "aW1hZ2U=",
      deadlineAt: Date.now() + 150_000,
      saved: [],
    },
  } as unknown as BulkImageJob;
}

afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

it("keeps the winning lease's original and thumbnail when a timed-out upload finishes", async () => {
  vi.useFakeTimers();
  database.$transaction.mockImplementation((work) => work(database));
  database.$executeRaw.mockResolvedValue(1);
  database.$queryRaw.mockResolvedValue([{ id: "image-job" }]);
  database.asset.findFirst.mockResolvedValue({ userId: "staff" });
  database.asset.updateMany.mockResolvedValue({ count: 1 });
  database.ioioWriteOperation.findFirst.mockResolvedValue({ id: "image-run" });
  database.userOrganization.findFirst.mockResolvedValue({ id: "membership" });

  const files = (filename: string) => ({
    originalPath: filename,
    thumbnailPath: filename.replace(".webp", "-thumbnail.webp"),
  });
  let finishUpload!: (result: ReturnType<typeof files>) => void;
  const slowUpload = new Promise<ReturnType<typeof files>>((resolve) => {
    finishUpload = resolve;
  });
  storage.uploadFile
    .mockReturnValueOnce(slowUpload)
    .mockImplementationOnce((_data, { filename }) =>
      Promise.resolve(files(filename))
    );

  const first = processBulkImageJob(job(new Date(Date.now() + 90_000)));
  await vi.advanceTimersByTimeAsync(PRODUCT_IMAGE_STAGE_MS);
  await first;
  expect(storage.uploadFile).toHaveBeenCalledTimes(1);

  const retry = job(new Date(Date.now() + 90_000));
  await processBulkImageJob(retry);
  const oldFilename = storage.uploadFile.mock.calls[0][1].filename as string;
  const newFilename = storage.uploadFile.mock.calls[1][1].filename as string;
  expect(newFilename).not.toBe(oldFilename);
  expect(database.asset.updateMany).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      where: expect.objectContaining({
        organizationId: "lab",
        mainImageStoragePath: null,
      }),
      data: expect.objectContaining({
        mainImageStoragePath: files(newFilename).originalPath,
        thumbnailImageStoragePath: files(newFilename).thumbnailPath,
      }),
    })
  );

  finishUpload(files(oldFilename));
  await vi.advanceTimersByTimeAsync(0);
  expect(storage.removeStorageImageObject.mock.calls).toEqual([
    [{ bucketName: "assets", objectPath: files(oldFilename).originalPath }],
    [{ bucketName: "assets", objectPath: files(oldFilename).thumbnailPath }],
  ]);
});
