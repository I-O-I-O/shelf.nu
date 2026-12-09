import { AsyncLocalStorage } from "node:async_hooks";
import { channel } from "node:diagnostics_channel";
import { mkdir, readFile, writeFile, appendFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import {
  discoverBulkProductImage,
  productEvidenceSchema,
} from "~/modules/ioio-staff/bulk-image-discovery.server";
import type { BulkImageMatch } from "~/modules/ioio-staff/bulk-image-discovery.server";

const rowSchema = productEvidenceSchema.extend({
  category: z.string(),
  cohort: z.enum(["original", "held-out"]),
  reference: z.string().url().optional(),
});

const [dataset, output] = process.argv.slice(2);
if (!dataset || !output)
  throw new Error("Provide a dataset JSON file and a local output directory.");
if (process.env.IOIO_BULK_IMAGE_PERMISSIONS)
  throw new Error(
    "Run the public benchmark without private catalogue permissions."
  );

const counters = new AsyncLocalStorage<Record<string, number>>();
const requests = channel("undici:request:create");
const countRequest = (value: unknown) => {
  const request = z
    .object({ request: z.object({ origin: z.string() }) })
    .safeParse(value);
  const scope = counters.getStore();
  if (scope && request.success) {
    const { origin } = request.data.request;
    scope[origin] = (scope[origin] ?? 0) + 1;
  }
};

async function runBenchmark() {
  const products = z
    .array(rowSchema)
    .parse(JSON.parse(await readFile(dataset, "utf8")));
  const fileOnly = process.env.IOIO_BENCHMARK_NO_CATEGORIES === "1";
  const coreOnly = process.env.IOIO_BENCHMARK_CORE_ONLY === "1";
  const stem = coreOnly
    ? "core-only"
    : fileOnly
    ? "file-search"
    : "with-categories";
  const runFolder = join(output, stem);
  await mkdir(runFolder, { recursive: false });
  const startedAt = Date.now();
  let nextOpenverseAt = 0;
  let openverseThrottled = false;

  requests.subscribe(countRequest);
  try {
    for (const [index, product] of products.entries()) {
      const byOrigin: Record<string, number> = {};
      const began = performance.now();
      const attempts: Array<{
        source: string;
        events: string[];
        error?: string;
      }> = [];
      let match: BulkImageMatch | null = null;
      await counters.run(byOrigin, async () => {
        for (const source of ["provided", "commons", "openverse"] as const) {
          if (source === "openverse") {
            if (coreOnly) continue;
            if (openverseThrottled) {
              attempts.push({ source, events: ["rate-limited"] });
              continue;
            }
            await delay(Math.max(0, nextOpenverseAt - Date.now()));
            // The controlled sample is below the documented daily allowance.
            // Production retains the database-backed eight-minute reservation.
            nextOpenverseAt = Date.now() + 3_800;
          }
          const events: string[] = [];
          try {
            match = await discoverBulkProductImage(product, source, {
              categorySearch: !fileOnly,
              onEvent: (event) => events.push(event),
            });
            attempts.push({ source, events });
          } catch (error) {
            const message =
              error instanceof Error ? error.message : String(error);
            if (source === "openverse" && /HTTP 429/.test(message))
              openverseThrottled = true;
            attempts.push({ source, events, error: message });
          }
          if (match) break;
        }
      });
      const { dataBase64, ...metadata } =
        (match as BulkImageMatch | null) ?? {};
      const image = dataBase64 ? `${index + 1}.webp` : null;
      if (dataBase64 && image)
        await writeFile(
          join(runFolder, image),
          Buffer.from(dataBase64, "base64")
        );
      await appendFile(
        join(runFolder, "results.jsonl"),
        JSON.stringify({
          index: index + 1,
          product,
          attempts,
          requests: Object.values(byOrigin).reduce(
            (total, count) => total + count,
            0
          ),
          byOrigin,
          elapsedMs: Math.round(performance.now() - began),
          image,
          ...metadata,
        }) + "\n"
      );
      await delay(900);
    }
    await writeFile(
      join(runFolder, "run.json"),
      JSON.stringify(
        {
          products: products.length,
          startedAt,
          finishedAt: Date.now(),
          coreOnly,
          fileOnly,
        },
        null,
        2
      )
    );
  } finally {
    requests.unsubscribe(countRequest);
  }
}

await runBenchmark();
