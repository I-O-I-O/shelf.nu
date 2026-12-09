import { z } from "zod";
import { ShelfError } from "~/utils/error";
import { assertSafeUrl, BlockedAddressError } from "~/utils/ssrf.server";
import type {
  BulkImageMatch,
  ProductEvidence,
} from "./bulk-image-discovery.server";
import {
  catalogueImagePermission,
  isRetryableImageLookup,
} from "./bulk-image-discovery.server";
import type { ImagePhase } from "./bulk-image-progress.server";
import {
  normalizeProductEvidence,
  readSingleCatalogueProduct,
  validateAndNormalizeImage,
} from "./product-enrichment.server";
import type { ImportImageAttempt } from "./product-enrichment.server";

const text = z.string().trim().min(1).max(200);
const url = z.string().max(2_048).url();
const candidateSchema = z.object({
  pageUrl: url,
  imageUrls: z.array(z.string().trim().min(1).max(2_048)).max(3),
  identity: z.object({
    manufacturer: text,
    model: text,
    mpn: text.nullable(),
    sku: text.nullable(),
    variant: text.nullable(),
  }),
  evidence: z.string().max(600),
  reuseEvidence: z
    .object({
      license: text.nullable(),
      termsUrl: url.nullable(),
      evidence: z.string().max(600),
    })
    .nullable(),
});
const replySchema = z.object({
  candidates: z.array(candidateSchema).max(3),
  usage: z.object({
    webSearch: z.number().int().min(0).max(2),
    webFetch: z.number().int().min(0).max(2),
  }),
});
export type ClaudeDiscoveryReply = z.infer<typeof replySchema>;

export const productReferencesSchema = z
  .array(
    url.transform((value, ctx) => {
      const parsed = catalogueUrl(value);
      if (parsed) return parsed.href;
      ctx.addIssue({ code: "custom", message: "Invalid product reference." });
      return z.NEVER;
    })
  )
  .max(2);

export type ClaudeImageDiscoveryInput = {
  manufacturer: string;
  productName: string;
  sku: string | null;
  mpn: string | null;
  knownVariants: string[];
};

/** A trusted isolated provider must enforce these budgets before dispatching tools. */
export interface ClaudeImageDiscoveryProvider {
  discover(
    input: ClaudeImageDiscoveryInput,
    policy: {
      allowedOrigins: readonly string[];
      tools: readonly ["WebSearch", "WebFetch"];
      maxSearchCalls: 2;
      maxFetchCalls: 2;
      maxCandidates: 3;
      signal: AbortSignal;
    }
  ): Promise<string>;
}

export type BulkClaudeDiscovery = {
  /** Rotate this when authorization, allowed origins or provider behavior changes. */
  profile: string;
  provider: ClaudeImageDiscoveryProvider;
  referenceOrigins: readonly string[];
};

export type AuthorizedBulkClaudeDiscovery = BulkClaudeDiscovery & {
  authorization: {
    unattendedSearchApproved: true;
    additionalChargesDisabled: true;
  };
};

export type ClaudeDiscoveryEvent =
  | "product-page-discovered"
  | "product-page-read"
  | "page-request-failed"
  | "direct-image-discovered"
  | "exact-product-verified"
  | "incorrect-variant"
  | "identifier-conflict"
  | "downloaded"
  | "reuse-confirmed"
  | "image-accepted"
  | "rate-limited";

function catalogueUrl(value: string) {
  if (
    !URL.canParse(value) ||
    !value.startsWith("https://") ||
    value.length > 2_048
  )
    return null;
  try {
    const target = assertSafeUrl(value);
    if (target.username || target.password) return null;
    target.hash = "";
    return target;
  } catch {
    return null;
  }
}

function catalogueImageUrl(value: string, pageUrl: URL) {
  if (
    value.startsWith("//") ||
    value.includes("\\") ||
    !URL.canParse(value, pageUrl)
  )
    return null;
  return catalogueUrl(new URL(value, pageUrl).href);
}

export class ClaudeImageRateLimitError extends Error {
  constructor(public readonly retryAfterMs = 60_000) {
    super("Claude image discovery was rate limited.");
  }
}

function retryDelay(error: unknown) {
  if (error instanceof ClaudeImageRateLimitError)
    return Number.isSafeInteger(error.retryAfterMs)
      ? Math.max(60_000, error.retryAfterMs)
      : 60_000;
  if (!(error instanceof ShelfError) || error.additionalData?.status !== 429)
    return;
  const header = error.additionalData.retryAfter;
  if (typeof header !== "string") return 60_000;
  const delay = /^\d{1,9}$/.test(header)
    ? Number(header) * 1000
    : Date.parse(header) - Date.now();
  return Number.isFinite(delay) ? Math.max(60_000, delay) : 60_000;
}

function normalizeName(value?: string | null) {
  return normalizeProductEvidence(value?.replace(/\+/g, " plus "));
}

function modelName(manufacturer: string, name?: string | null) {
  const model = normalizeName(name);
  return model.startsWith(manufacturer + " ")
    ? model.slice(manufacturer.length + 1)
    : model;
}

type CatalogueProduct = NonNullable<
  Awaited<ReturnType<typeof readSingleCatalogueProduct>>
>;

function codeKey(value?: string | null) {
  return normalizeName(value).replaceAll(" ", "");
}

function manufacturerMatches(brand: string, page: CatalogueProduct) {
  const claimed = normalizeName(page.declaredManufacturer);
  if (!claimed) return normalizeName(page.name).startsWith(brand + " ");
  return (
    claimed === brand || (brand === "bosch" && claimed === "bosch professional")
  );
}

function exactCatalogueIdentity(
  expected: ClaudeImageDiscoveryInput,
  product: CatalogueProduct
) {
  const brand = normalizeName(expected.manufacturer);
  if (!brand || !manufacturerMatches(brand, product)) return false;
  const expectedModel = modelName(brand, expected.productName);
  const publisherModel = modelName(brand, product.name);
  const sameMpn = Boolean(
    expected.mpn && codeKey(product.mpn) === codeKey(expected.mpn)
  );
  const sameSku = Boolean(
    expected.sku && codeKey(product.sku) === codeKey(expected.sku)
  );
  if ((expected.mpn && !sameMpn) || (!expected.mpn && expected.sku && !sameSku))
    return false;
  if (publisherModel === expectedModel) return true;
  // Bosch Professional uses PRO as a brand-line prefix. Require the exact order number.
  return (
    brand === "bosch" &&
    normalizeName(product.declaredManufacturer) === "bosch professional" &&
    sameMpn &&
    publisherModel === "pro " + expectedModel
  );
}

async function requestCandidates(
  input: ClaudeImageDiscoveryInput,
  { provider, referenceOrigins }: BulkClaudeDiscovery,
  parentSignal?: AbortSignal
) {
  const timeout = AbortSignal.timeout(35_000);
  const signal = parentSignal
    ? AbortSignal.any([parentSignal, timeout])
    : timeout;
  signal.throwIfAborted();
  let onAbort: (() => void) | undefined;
  try {
    const cancelled = new Promise<never>((_, reject) => {
      onAbort = () =>
        reject(new Error("Claude discovery exceeded its time limit."));
      signal.addEventListener("abort", onAbort, { once: true });
    });
    const output = await Promise.race([
      provider.discover(input, {
        allowedOrigins: referenceOrigins,
        tools: ["WebSearch", "WebFetch"],
        maxSearchCalls: 2,
        maxFetchCalls: 2,
        maxCandidates: 3,
        signal,
      }),
      cancelled,
    ]);
    if (typeof output !== "string" || Buffer.byteLength(output) > 16_384)
      throw new Error("Claude discovery returned an invalid response.");
    return replySchema.parse(JSON.parse(output)).candidates;
  } finally {
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}

export function claudeDiscoveryInput(
  product: ProductEvidence
): ClaudeImageDiscoveryInput | null {
  const manufacturer = product.manufacturer?.trim();
  const productName = product.title.trim();
  if (
    !manufacturer ||
    !productName ||
    manufacturer.length > 120 ||
    productName.length > 160
  )
    return null;
  return {
    manufacturer,
    productName,
    sku: product.supplierPartNumber?.trim().slice(0, 120) || null,
    mpn: product.manufacturerPartNumber?.trim().slice(0, 120) || null,
    knownVariants: product.knownVariants ?? [],
  };
}

export async function discoverClaudeProductImage(
  product: ProductEvidence,
  discovery: BulkClaudeDiscovery,
  options: {
    onEvent?: (event: ClaudeDiscoveryEvent) => void;
    signal?: AbortSignal;
    onPhase?: (phase: ImagePhase) => Promise<void>;
    canContinue?: () => Promise<boolean>;
  } = {}
): Promise<{
  match: BulkImageMatch | null;
  references: string[];
  sourceUnavailable: boolean;
  retryAfterMs?: number;
}> {
  const input = claudeDiscoveryInput(product);
  const references = new Set<string>();
  let sourceUnavailable = false;
  let retryAfterMs: number | undefined;
  if (!input) return { match: null, references: [], sourceUnavailable };
  const emit = options.onEvent;
  const recordRateLimit = (error: unknown) => {
    const delay = retryDelay(error);
    if (!delay) return;
    retryAfterMs = Math.max(retryAfterMs ?? 0, delay);
    emit?.("rate-limited");
  };
  let candidates: ClaudeDiscoveryReply["candidates"];
  try {
    candidates = await requestCandidates(input, discovery, options.signal);
  } catch (error) {
    recordRateLimit(error);
    if (!retryAfterMs) throw error;
    return {
      match: null,
      references: [],
      sourceUnavailable: true,
      retryAfterMs,
    };
  }
  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (options.canContinue && !(await options.canContinue())) break;
    const pageUrl = catalogueUrl(candidate.pageUrl);
    if (
      !pageUrl ||
      !discovery.referenceOrigins.includes(pageUrl.origin) ||
      seen.has(pageUrl.href)
    )
      continue;
    seen.add(pageUrl.href);
    emit?.("product-page-discovered");
    if (candidate.imageUrls.some((value) => catalogueImageUrl(value, pageUrl)))
      emit?.("direct-image-discovered");
    await options.onPhase?.("validating");
    let page: CatalogueProduct | null;
    try {
      page = await readSingleCatalogueProduct(
        pageUrl.href,
        { ...product, rowNumber: 1 },
        discovery.referenceOrigins,
        options.signal
      );
    } catch (error) {
      if (
        !(error instanceof BlockedAddressError) &&
        isRetryableImageLookup(error)
      )
        sourceUnavailable = true;
      emit?.("page-request-failed");
      recordRateLimit(error);
      if (retryAfterMs) break;
      continue;
    }
    emit?.("product-page-read");
    if (!page || !exactCatalogueIdentity(input, page)) {
      const expectedBrand = normalizeName(input.manufacturer);
      const expectedModel = modelName(expectedBrand, input.productName);
      const actualModel = modelName(expectedBrand, page?.name);
      if (page && manufacturerMatches(expectedBrand, page) && actualModel) {
        if (actualModel === expectedModel) emit?.("identifier-conflict");
        else if (
          actualModel.startsWith(expectedModel + " ") ||
          expectedModel.startsWith(actualModel + " ") ||
          input.knownVariants.some(
            (variant) => modelName(expectedBrand, variant) === actualModel
          )
        )
          emit?.("incorrect-variant");
      }
      continue;
    }
    const finalPage = catalogueUrl(page.finalUrl);
    if (!finalPage || !discovery.referenceOrigins.includes(finalPage.origin))
      continue;
    references.add(finalPage.href);
    emit?.("exact-product-verified");

    // A search response can suggest media and rights evidence. Only the exact
    // structured product and an independently configured reuse grant can bind them.
    const approvedImage =
      page.image && catalogueImageUrl(page.image, finalPage);
    if (
      !approvedImage ||
      (candidate.imageUrls.length &&
        !candidate.imageUrls.some(
          (value) =>
            catalogueImageUrl(value, finalPage)?.href === approvedImage.href
        ))
    )
      continue;
    const grant = catalogueImagePermission(product, finalPage.href);
    if (
      !grant ||
      !grant.origins.includes(finalPage.origin) ||
      !grant.origins.includes(approvedImage.origin)
    )
      continue;
    emit?.("reuse-confirmed");
    if (options.canContinue && !(await options.canContinue())) break;
    const attempt: ImportImageAttempt = {
      productIdentityBuilt: true,
      searchAttempted: true,
      searchProvider: "claude",
      searchResultCount: seen.size,
      imageMetadataFound: true,
      imageDownloadAttempted: false,
      downloadBytes: 0,
      imageProcessed: false,
      finalBytes: 0,
    };
    const result = await validateAndNormalizeImage(
      {
        url: approvedImage.href,
        sourceUrl: finalPage.href,
        sourceName: page.name,
        source: "CLAUDE_CATALOGUE",
        license: grant.license,
      },
      attempt,
      grant.origins,
      {
        onError: recordRateLimit,
        signal: options.signal,
        onPhase: options.onPhase,
      }
    );
    if (attempt.downloadBytes) emit?.("downloaded");
    if (result.status === "IMAGE_FETCH_FAILED") sourceUnavailable = true;
    if (retryAfterMs) break;
    if (result.status !== "IMAGE_FOUND" || !result.dataBase64) continue;
    emit?.("image-accepted");
    return {
      match: {
        ...result,
        termsUrl: grant.termsUrl,
        identityUrl: finalPage.href,
        imageUrl: approvedImage.href,
      },
      references: [...references],
      sourceUnavailable,
    };
  }
  return {
    match: null,
    references: [...references],
    sourceUnavailable,
    retryAfterMs,
  };
}
