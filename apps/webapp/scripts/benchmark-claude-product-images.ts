import { z } from "zod";
import { discoverClaudeProductImage } from "~/modules/ioio-staff/bulk-image-claude.server";
import type {
  BulkClaudeDiscovery,
  ClaudeDiscoveryEvent,
} from "~/modules/ioio-staff/bulk-image-claude.server";
import { productEvidenceSchema } from "~/modules/ioio-staff/bulk-image-discovery.server";
import type { ProductEvidence } from "~/modules/ioio-staff/bulk-image-discovery.server";
import { recordedProducts } from "../test/fixtures/ioio-claude-image-discovery/records";

/** Run the same independent verification with an approved or recorded provider. */
export async function evaluateClaudeProducts(
  products: readonly ProductEvidence[],
  discovery: BulkClaudeDiscovery
) {
  const report: Array<{
    product: ProductEvidence;
    events: ClaudeDiscoveryEvent[];
    references: string[];
    retryAfterMs?: number;
    sourceUnavailable: boolean;
    error?: string;
  }> = [];
  for (const product of products) {
    const events: ClaudeDiscoveryEvent[] = [];
    try {
      const result = await discoverClaudeProductImage(product, discovery, {
        onEvent: (event) => events.push(event),
      });
      report.push({
        product,
        events: [...new Set(events)],
        references: result.references,
        retryAfterMs: result.retryAfterMs,
        sourceUnavailable: result.sourceUnavailable,
      });
    } catch (error) {
      report.push({
        product,
        events: [...new Set(events)],
        references: [],
        sourceUnavailable: true,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return report;
}

async function replay() {
  const origins = z
    .array(
      z
        .string()
        .url()
        .refine(
          (value) =>
            value.startsWith("https://") && new URL(value).origin === value
        )
    )
    .min(1)
    .parse(process.argv.slice(2));
  if (process.env.IOIO_BULK_IMAGE_PERMISSIONS)
    throw new Error(
      "Run the public replay without private catalogue reuse grants."
    );

  const results = [];
  for (const { product, reply, record } of recordedProducts) {
    const report = await evaluateClaudeProducts(
      [productEvidenceSchema.parse(product)],
      {
        provider: { discover: async () => JSON.stringify(reply) },
        profile: "recorded",
        referenceOrigins: origins,
      }
    );
    results.push({
      product: record.requestedProduct,
      reportedPages: reply.candidates.length,
      reportedDirectImages: reply.candidates.reduce(
        (count, row) =>
          count +
          row.imageUrls.filter((url) => url.startsWith("https://")).length,
        0
      ),
      ...report.map(({ product: _product, ...result }) => result)[0],
    });
  }
  process.stdout.write(JSON.stringify(results, null, 2) + "\n");
}

if (process.argv[1]?.endsWith("benchmark-claude-product-images.ts"))
  await replay();
