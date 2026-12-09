import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ShelfError } from "~/utils/error";
import { safeFetch } from "~/utils/ssrf.server";
import type * as ssrf from "~/utils/ssrf.server";
import {
  ClaudeImageRateLimitError,
  discoverClaudeProductImage,
} from "./bulk-image-claude.server";
import type {
  BulkClaudeDiscovery,
  ClaudeDiscoveryEvent,
  ClaudeDiscoveryReply,
  ClaudeImageDiscoveryProvider,
} from "./bulk-image-claude.server";
import { recordedProducts } from "../../../test/fixtures/ioio-claude-image-discovery/records";

// why: replay the recorded candidate URLs without contacting Claude or third-party sites.
vi.mock("~/utils/ssrf.server", async (importOriginal) => ({
  ...(await importOriginal<typeof ssrf>()),
  safeFetch: vi.fn(),
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

const arduino = recordedProducts[0];
const arduinoCandidate = arduino.reply.candidates[0];
const arduinoDoc = arduino.record.otherEvidence![0];
const orgTerms = "https://docs.arduino.cc/qa-reuse-grant";

function rediscover(
  reply: ClaudeDiscoveryReply,
  origins = reply.candidates.map(
    (candidate) => new URL(candidate.pageUrl).origin
  )
) {
  const provider: ClaudeImageDiscoveryProvider = {
    discover: vi.fn(() => Promise.resolve(JSON.stringify(reply))),
  };
  return { profile: "test-replay", provider, referenceOrigins: origins };
}

function structuredPage(fields: unknown, finalUrl?: string) {
  return {
    contentType: "text/html",
    buffer: Buffer.from(
      `<script type="application/ld+json">${JSON.stringify(fields)}</script>`
    ),
    finalUrl,
  };
}

function grant(origin: string, termsUrl = orgTerms) {
  vi.stubEnv(
    "IOIO_BULK_IMAGE_PERMISSIONS",
    JSON.stringify([
      {
        kind: "catalogue-origin",
        pageOrigin: origin,
        origins: [origin],
        license: "Test-only reuse grant",
        termsUrl,
      },
    ])
  );
}

describe("Claude replay", () => {
  it.each(recordedProducts)(
    "replays $record.requestedProduct while requiring independent licence evidence",
    async ({ product, record, reply }) => {
      const events: ClaudeDiscoveryEvent[] = [];
      vi.mocked(safeFetch).mockResolvedValue(
        structuredPage({
          "@type": "Product",
          brand: product.manufacturer,
          name: record.id.startsWith("seeed-")
            ? record.reportedProduct
            : product.title,
          mpn: record.mpn ?? record.reportedOrderNumber,
          sku: record.reportedSku,
          image: record.imageCandidates[0].url,
        })
      );
      const discovery = rediscover(reply);
      const result = await discoverClaudeProductImage(product, discovery, {
        onEvent: (event) => events.push(event),
      });

      expect(events).toContain("product-page-discovered");
      expect(events).toContain("direct-image-discovered");
      expect(events).not.toContain("reuse-confirmed");
      expect(events).not.toContain("downloaded");
      expect(result.match).toBeNull();
      expect(
        vi
          .mocked(safeFetch)
          .mock.calls.every(([, options]) => options?.includeFinalUrl)
      ).toBe(true);
      expect(discovery.provider.discover).toHaveBeenCalledWith(
        expect.objectContaining({
          manufacturer: product.manufacturer,
          productName: product.title,
          sku: product.supplierPartNumber ?? null,
          mpn: product.manufacturerPartNumber ?? null,
          knownVariants: product.knownVariants ?? [],
        }),
        expect.objectContaining({
          tools: ["WebSearch", "WebFetch"],
          maxSearchCalls: 2,
          maxFetchCalls: 2,
          maxCandidates: 3,
          signal: expect.any(AbortSignal),
        })
      );
      if (record.id.startsWith("seeed-")) {
        expect(events).toContain("incorrect-variant");
        expect(result.references).toEqual([]);
      } else {
        expect(events).toContain("exact-product-verified");
        expect(result.references).toContain(record.productPageUrl);
      }
    }
  );

  it("rejects the pre-soldered Seeed SKU even if its catalogue has an approved reuse grant", async () => {
    const { product, reply } = recordedProducts[2];
    grant(
      "https://www.seeedstudio.com",
      "https://www.seeedstudio.com/test-reuse"
    );
    vi.mocked(safeFetch).mockResolvedValueOnce(
      structuredPage({
        "@type": "Product",
        name: "Seeed Studio XIAO ESP32-S3 Sense (Pre-Soldered)",
        sku: "102010635",
        image: reply.candidates[0].imageUrls[0],
      })
    );
    const result = await discoverClaudeProductImage(product, rediscover(reply));
    expect(result).toMatchObject({ match: null, references: [] });
    expect(safeFetch).toHaveBeenCalledTimes(1);
  });

  it("retains the branded Bosch exact order-number reference without clearing retail media", async () => {
    const { product, reply } = recordedProducts[5];
    vi.mocked(safeFetch).mockResolvedValueOnce(
      structuredPage({
        "@type": "Product",
        brand: "Bosch Professional",
        name: "PRO GSR 12V-15",
        mpn: "0601868101",
        image: reply.candidates[0].imageUrls[0],
      })
    );
    const result = await discoverClaudeProductImage(product, rediscover(reply));
    expect(result).toMatchObject({
      match: null,
      references: [reply.candidates[0].pageUrl],
    });
    expect(safeFetch).toHaveBeenCalledTimes(1);
  });

  it("ignores purported licence evidence and unapproved origins", async () => {
    const candidate = {
      ...arduinoCandidate,
      pageUrl: "https://127.0.0.1/private",
      reuseEvidence: {
        license: "CC0",
        termsUrl: null,
        evidence: "Claimed by model",
      },
    };
    const result = await discoverClaudeProductImage(
      arduino.product,
      rediscover({ ...arduino.reply, candidates: [candidate] })
    );
    expect(result).toMatchObject({ match: null, references: [] });
    expect(safeFetch).not.toHaveBeenCalled();
  });

  it("restricts redirects and resolves independently corroborated relative images against the final page URL", async () => {
    const initialUrl = arduinoDoc.productPageUrl;
    const finalUrl = initialUrl + "/";
    const imagePath = "official-front.png";
    const origin = new URL(initialUrl).origin;
    const events: ClaudeDiscoveryEvent[] = [];
    grant(origin);
    const discovery = rediscover({
      ...arduino.reply,
      candidates: [
        {
          ...arduinoCandidate,
          pageUrl: initialUrl,
          imageUrls: [arduinoDoc.relativeImagePath, imagePath],
        },
      ],
    });
    vi.mocked(safeFetch)
      .mockResolvedValueOnce(
        structuredPage(
          {
            "@type": "Product",
            brand: "Arduino",
            name: "Uno R4 WiFi",
            mpn: "ABX00087",
            image: imagePath,
          },
          finalUrl
        )
      )
      .mockResolvedValueOnce({
        contentType: "image/png",
        buffer: await sharp({
          create: {
            channels: 3,
            width: 128,
            height: 128,
            background: "#115599",
          },
        })
          .png()
          .toBuffer(),
      });
    const result = await discoverClaudeProductImage(
      arduino.product,
      discovery,
      {
        onEvent: (event) => events.push(event),
      }
    );
    expect(result.match).toMatchObject({
      status: "IMAGE_FOUND",
      source: "CLAUDE_CATALOGUE",
      license: "Test-only reuse grant",
      termsUrl: orgTerms,
      identityUrl: finalUrl,
      imageUrl: finalUrl + imagePath,
      mimeType: "image/webp",
    });
    expect(result.references).toEqual([finalUrl]);
    expect(events).toEqual([
      "product-page-discovered",
      "direct-image-discovered",
      "product-page-read",
      "exact-product-verified",
      "reuse-confirmed",
      "downloaded",
      "image-accepted",
    ]);
    expect(safeFetch).toHaveBeenLastCalledWith(
      finalUrl + imagePath,
      expect.objectContaining({
        allowedOrigins: [origin],
      })
    );
  });

  it.each([
    {
      kind: "an SVG served as a PNG",
      bytes: Buffer.from("<svg><script>bad()</script></svg>"),
    },
    { kind: "oversized image data", bytes: Buffer.alloc(8 * 1024 * 1024 + 1) },
  ])(
    "rejects $kind even with independent identity and permission",
    async ({ bytes }) => {
      const origin = new URL(arduinoCandidate.pageUrl).origin;
      grant(origin);
      const reply = { ...arduino.reply, candidates: [arduinoCandidate] };
      vi.mocked(safeFetch)
        .mockResolvedValueOnce(
          structuredPage({
            "@type": "Product",
            brand: "Arduino",
            name: "Uno R4 WiFi",
            mpn: "ABX00087",
            image: arduinoCandidate.imageUrls[0],
          })
        )
        .mockResolvedValueOnce({ contentType: "image/png", buffer: bytes });
      const result = await discoverClaudeProductImage(
        arduino.product,
        rediscover(reply)
      );
      expect(result).toMatchObject({
        match: null,
        references: [arduinoCandidate.pageUrl],
      });
    }
  );

  it("rejects a page with grouped products and a shared hero", async () => {
    vi.mocked(safeFetch).mockResolvedValueOnce(
      structuredPage([
        { "@type": "ProductGroup", name: "Uno R4" },
        {
          "@type": "Product",
          brand: "Arduino",
          name: "Uno R4 WiFi",
          mpn: "ABX00087",
        },
      ])
    );
    const reply = { ...arduino.reply, candidates: [arduinoCandidate] };
    const result = await discoverClaudeProductImage(
      arduino.product,
      rediscover(reply)
    );
    expect(result).toMatchObject({ match: null, references: [] });
    expect(safeFetch).toHaveBeenCalledTimes(1);
  });

  it("stops this stage and returns the retry time after an independent 429", async () => {
    const reported = arduino.record.reportedFailures![0];
    const reply = {
      ...arduino.reply,
      candidates: [
        { ...arduinoCandidate, pageUrl: reported.url },
        arduinoCandidate,
      ],
    };
    vi.mocked(safeFetch).mockRejectedValueOnce(
      new ShelfError({
        cause: null,
        label: "Assets",
        message: "Too many requests",
        additionalData: {
          status: reported.httpStatus,
          retryAfter: String(reported.retryAfterSeconds),
        },
      })
    );
    const events: ClaudeDiscoveryEvent[] = [];
    const result = await discoverClaudeProductImage(
      arduino.product,
      rediscover(reply),
      {
        onEvent: (event) => events.push(event),
      }
    );
    expect(result).toMatchObject({ match: null, retryAfterMs: 60_000 });
    expect(events).toContain("rate-limited");
    expect(safeFetch).toHaveBeenCalledTimes(1);
  });

  it("honors provider throttling without issuing a page request", async () => {
    const discovery: BulkClaudeDiscovery = {
      ...rediscover(arduino.reply),
      provider: {
        discover: vi
          .fn()
          .mockRejectedValue(new ClaudeImageRateLimitError(120_000)),
      },
    };
    await expect(
      discoverClaudeProductImage(arduino.product, discovery)
    ).resolves.toMatchObject({ match: null, retryAfterMs: 120_000 });
    expect(safeFetch).not.toHaveBeenCalled();
  });

  it("rejects out-of-budget provider output and cancels independent reads", async () => {
    const invalid = rediscover({
      ...arduino.reply,
      usage: { webSearch: 3, webFetch: 1 },
    });
    await expect(
      discoverClaudeProductImage(arduino.product, invalid)
    ).rejects.toThrow();
    await expect(
      discoverClaudeProductImage(arduino.product, rediscover(arduino.reply), {
        canContinue: () => Promise.resolve(false),
      })
    ).resolves.toMatchObject({ match: null, references: [] });
    expect(safeFetch).not.toHaveBeenCalled();
  });
});
