import { z } from "zod";
import { ShelfError } from "~/utils/error";
import { safeFetch } from "~/utils/ssrf.server";
import {
  creditProductImage,
  imageAttributionSchema,
} from "./bulk-image-attribution.server";
import type { ImageAttribution } from "./bulk-image-attribution.server";
import { findCatalogueImage } from "./bulk-image-catalogues.server";
import { findLicensedIllustration } from "./bulk-image-illustrations.server";
import type { ImagePhase } from "./bulk-image-progress.server";
import {
  IMPORT_IMAGE_SOURCE_MAX_BYTES,
  buildProductSearchQueries,
  normalizeProductEvidence,
  lookupProductPageImage,
  processStaffImportImageUpload,
  validateAndNormalizeImage,
} from "./product-enrichment.server";
import type { ImportProductImageProposal } from "./product-enrichment.server";

export const productEvidenceSchema = z.object({
  title: z.string(),
  manufacturer: z.string().nullish(),
  manufacturerPartNumber: z.string().nullish(),
  supplierName: z.string().nullish(),
  supplierPartNumber: z.string().nullish(),
  productUrl: z.string().nullish(),
  productImageUrl: z.string().nullish(),
  knownVariants: z.array(z.string().max(120)).max(8).optional(),
});

export type ProductEvidence = z.infer<typeof productEvidenceSchema>;

const headers = {
  accept: "application/json",
  "user-agent": "IOIO-Shelf/1.0 (https://github.com/I-O-I-O/shelf.nu)",
};

function asExactName(value: string) {
  return normalizeProductEvidence(
    value
      .replace(/^File:/i, "")
      .replace(/\.(?:png|jpe?g|webp)$/i, "")
      .replace(/\+/g, " plus ")
      .replace(/\s*[-–]\s*(?:front|back|side|top|bottom)(?: view)?$/i, "")
  );
}

export function matchesPublicImageTitle(
  product: ProductEvidence,
  title: string
) {
  const name = asExactName(title);
  const model = asExactName(product.title);
  const brand = asExactName(product.manufacturer ?? "");
  if (!model || model === brand) return false;
  if (!brand) return hasSearchableIdentity(product) && name === model;
  const fullName = model.startsWith(brand + " ") ? model : brand + " " + model;
  const mpn = asExactName(product.manufacturerPartNumber ?? "");
  return name === fullName || (mpn.length >= 4 && name === brand + " " + mpn);
}

const reusePermission = z.object({
  origins: z.array(z.string().url()).min(1),
  license: z.string().min(1).max(40),
  termsUrl: z.string().url(),
});

const permissionSchema = z.union([
  reusePermission.extend({
    product: productEvidenceSchema,
    url: z.string().url(),
    kind: z.enum(["catalogue", "document"]),
  }),
  reusePermission.extend({
    kind: z.literal("catalogue-origin"),
    pageOrigin: z.string().url(),
  }),
]);

function readPermissions(product: ProductEvidence) {
  const entries = process.env.IOIO_BULK_IMAGE_PERMISSIONS;
  if (!entries) return [];
  const permissions = z.array(permissionSchema).parse(JSON.parse(entries));
  return permissions.flatMap((entry) => {
    if (entry.kind !== "catalogue-origin") {
      return sameProduct(product, entry.product) ? [entry] : [];
    }
    const url = product.productUrl;
    if (!url || !URL.canParse(url) || new URL(url).origin !== entry.pageOrigin)
      return [];
    return [{ ...entry, kind: "catalogue" as const, product, url }];
  });
}

export function catalogueImagePermission(
  product: ProductEvidence,
  pageUrl: string
) {
  return readPermissions({ ...product, productUrl: pageUrl }).find(
    (entry) => entry.kind === "catalogue" && entry.url === pageUrl
  );
}

export function hasSearchableIdentity(product: ProductEvidence) {
  return Boolean(
    product.manufacturer ||
      (/\b(?=[a-z0-9-]*[a-z])(?=[a-z0-9-]*\d)[a-z0-9-]{3,}\b/i.test(
        product.title
      ) &&
        product.title.trim().split(/\s+/).length > 1)
  );
}

function sameProduct(left: ProductEvidence, right: ProductEvidence) {
  const brand = asExactName(left.manufacturer ?? "");
  const rightBrand = asExactName(right.manufacturer ?? "");
  const title = asExactName(right.title);
  const fullTitle = title.startsWith(rightBrand + " ")
    ? title
    : rightBrand + " " + title;
  return Boolean(
    brand &&
      brand === rightBrand &&
      matchesPublicImageTitle(left, fullTitle) &&
      normalizeProductEvidence(left.manufacturerPartNumber) ===
        normalizeProductEvidence(right.manufacturerPartNumber)
  );
}

const COMMONS = "https://commons.wikimedia.org";
const WIKIMEDIA_UPLOAD = "https://upload.wikimedia.org";
const searchOrigins = [COMMONS, "https://api.openverse.org"];

async function readJson(url: URL, signal?: AbortSignal) {
  const response = await safeFetch(url.href, {
    headers,
    allowedOrigins: searchOrigins,
    maxBytes: 512 * 1024,
    timeoutMs: 10_000,
    ...(signal ? { signal } : {}),
  });
  return JSON.parse(response.buffer.toString("utf8")) as unknown;
}

const metadataValue = z.object({ value: z.string() }).optional();
const commonsResponse = z.object({
  query: z
    .object({
      pages: z.array(
        z.object({
          title: z.string(),
          ns: z.number(),
          index: z.number().optional(),
          imageinfo: z
            .array(
              z.object({
                url: z.string(),
                descriptionurl: z.string(),
                mime: z.string().optional(),
                size: z.number().optional(),
                extmetadata: z
                  .object({
                    License: metadataValue,
                    LicenseUrl: metadataValue,
                    Artist: metadataValue,
                    Credit: metadataValue,
                    Restrictions: metadataValue,
                    ImageDescription: metadataValue,
                  })
                  .optional(),
              })
            )
            .optional(),
        })
      ),
    })
    .optional(),
  error: z.object({ code: z.string() }).optional(),
});

async function commonsPages(
  search: Record<string, string>,
  signal?: AbortSignal
) {
  const url = new URL("/w/api.php", COMMONS);
  url.search = new URLSearchParams({
    ...search,
    action: "query",
    prop: "imageinfo",
    iiprop: "url|extmetadata|mime|size",
    iiextmetadatafilter:
      "License|LicenseUrl|Artist|Credit|Restrictions|ImageDescription",
    format: "json",
    formatversion: "2",
    maxlag: "5",
  }).toString();
  const response = commonsResponse.parse(await readJson(url, signal));
  if (response.error)
    throw new Error("Wikimedia Commons temporarily unavailable.");
  return (response.query?.pages ?? []).sort(
    (a, b) => (a.index ?? 999) - (b.index ?? 999)
  );
}

type CommonsPage = Awaited<ReturnType<typeof commonsPages>>[number];

function plainMetadata(value = "") {
  return (
    value
      .replace(/<[^>]*>/g, " ")
      .replace(
        /&(amp|quot|apos|nbsp|lt|gt|#39);/g,
        (entity) =>
          ({
            "&amp;": "&",
            "&quot;": '"',
            "&apos;": "'",
            "&#39;": "'",
            "&nbsp;": " ",
            "&lt;": "<",
            "&gt;": ">",
          })[entity] ?? " "
      )
      // eslint-disable-next-line no-control-regex -- strip control characters from public attribution text.
      .replace(/[\u0000-\u001f\u007f]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
  );
}

function normalizedDepiction(value: string) {
  return asExactName(value)
    .replace(/\brev\s*(\d+)\b/g, "r$1")
    .replace(/\b(fluke|mega)(?=\d)/g, "$1 ")
    .replace(/\b(\d+)\s+(v|b|d|e|z)\b/g, "$1$2");
}

function exactDepiction(
  product: ProductEvidence,
  page: CommonsPage,
  fromExactCategory: boolean
) {
  const metadata = page.imageinfo?.[0]?.extmetadata;
  const description = plainMetadata(metadata?.ImageDescription?.value);
  const title = page.title;
  if (
    !description ||
    /\b(clone|counterfeit|replica|knockoff|compatible|compared|comparison|disassembl\w*|teardown|pinout|schematic|pcb only|prototype|package|unboxing|taken with|photographed with)\b/i.test(
      title + " " + description
    )
  )
    return false;

  const label = normalizedDepiction(title);
  const notes = normalizedDepiction(description);
  const brand = normalizedDepiction(product.manufacturer ?? "");
  const model = normalizedDepiction(product.title);
  if (!model || model === brand) return false;
  const name =
    brand && !model.startsWith(brand + " ") ? brand + " " + model : model;
  const part = normalizedDepiction(product.manufacturerPartNumber ?? "");
  if (
    part &&
    ![name, label, notes].some((value) =>
      (" " + value + " ").includes(" " + part + " ")
    )
  )
    return false;
  const identities = [name];
  if (part.length >= 4 && brand && !part.startsWith(brand + " "))
    identities.push(brand + " " + part);
  // One grounded label must establish the exact model. The other must independently name it.
  const allowedSuffix =
    /^(?:(?:front|left|right|rear|side|top|bottom|back|view|angle|main|body|board|development|computer|sbc|oscilloscope|multimeter|microphone|handy|digital|audio|recorder|camera|dslr|single|channel|channels|photo|photograph|render|image|mhz|dmm|rms|true|industrial|head|\d+)\s*)*$/;
  return identities.some((identity) => {
    const phrase = " " + identity + " ";
    const prefix = label.indexOf(identity + " ");
    const safeTitle =
      label === identity ||
      (prefix >= 0 &&
        allowedSuffix.test(label.slice(prefix + identity.length).trim()) &&
        /^(?:[a-z]{1,3}\d+ |micro |\d+ |\d{4} |)$/.test(
          label.slice(0, prefix)
        ));
    if (!(" " + notes + " ").includes(phrase)) return false;
    return (
      safeTitle ||
      (fromExactCategory &&
        (" " + label + " ").includes(phrase) &&
        /^(?:with lens|with kit lens)$/.test(
          label.slice(label.indexOf(identity) + identity.length).trim()
        ))
    );
  });
}

function readCommonsCredit(page: CommonsPage) {
  const file = page.imageinfo?.[0];
  const metadata = file?.extmetadata;
  if (
    !file ||
    !metadata ||
    metadata.Restrictions?.value ||
    !URL.canParse(file.url) ||
    !URL.canParse(file.descriptionurl) ||
    new URL(file.url).origin !== WIKIMEDIA_UPLOAD ||
    new URL(file.descriptionurl).origin !== COMMONS
  )
    return null;
  const license = metadata.License?.value.toLowerCase();
  if (
    license === "cc0" ||
    license === "cc-zero" ||
    license === "pdm" ||
    (license === "pd" &&
      /^own work$/i.test(plainMetadata(metadata.Credit?.value)))
  ) {
    const publicDomain = license === "pd" || license === "pdm";
    return {
      license: publicDomain ? "Public domain" : "CC0 1.0",
      licenseUrl: publicDomain
        ? "https://creativecommons.org/publicdomain/mark/1.0/"
        : "https://creativecommons.org/publicdomain/zero/1.0/",
      author: plainMetadata(metadata.Artist?.value) || "Wikimedia Commons",
      sourceUrl: file.descriptionurl,
      title: page.title,
    };
  }
  const cc = /^cc-(by(?:-sa)?)-(2\.[05]|3\.0|4\.0)$/.exec(license ?? "");
  const author = plainMetadata(metadata.Artist?.value);
  const expectedLicense =
    cc && `https://creativecommons.org/licenses/${cc[1]}/${cc[2]}/`;
  const statedLicense = metadata.LicenseUrl?.value
    .replace(/^http:/, "https:")
    .replace(/(?:deed|legalcode)(?:\.[\w-]+)?$/, "")
    .replace(/\/?$/, "/");
  if (!cc || !author || statedLicense !== expectedLicense) return null;
  return {
    author,
    license: `CC ${cc[1].toUpperCase()} ${cc[2]}`,
    licenseUrl: expectedLicense,
    sourceUrl: file.descriptionurl,
    title: page.title,
  };
}

const openverseResponse = z.object({
  results: z.array(
    z.object({
      title: z.string().nullish(),
      foreign_landing_url: z.string(),
    })
  ),
});

async function openversePages(query: string, signal?: AbortSignal) {
  const url = new URL("https://api.openverse.org/v1/images/");
  url.search = new URLSearchParams({
    q: query,
    license: "cc0,pdm,by,by-sa",
    page_size: "10",
  }).toString();
  const results = openverseResponse.parse(await readJson(url, signal)).results;
  const references = results.flatMap<{ id?: string; title?: string }>(
    (result) => {
      if (!result.title || !URL.canParse(result.foreign_landing_url)) return [];
      const landing = new URL(result.foreign_landing_url);
      if (landing.origin !== COMMONS) return [];
      const id = landing.searchParams.get("curid");
      if (id && /^\d+$/.test(id)) return [{ id }];
      const title = /^\/wiki\/(File(?::|%3A)[^|]+)$/i.exec(
        landing.pathname
      )?.[1];
      return title ? [{ title: decodeURIComponent(title) }] : [];
    }
  );
  const ids = references.flatMap((ref) => (ref.id ? [ref.id] : []));
  if (ids.length) return commonsPages({ pageids: ids.join("|") }, signal);
  const titles = references.flatMap((ref) =>
    ref.title && !ref.title.includes("|") ? [ref.title] : []
  );
  return titles.length
    ? commonsPages({ titles: titles.join("|") }, signal)
    : [];
}

export type DiscoveryEvent =
  | "identified"
  | "candidate"
  | "identity-rejected"
  | "licensing-rejected"
  | "download-failed"
  | "processing-failed";

type DiscoveryOptions = {
  signal?: AbortSignal;
  onPhase?: (phase: ImagePhase) => Promise<void>;
  onEvent?: (event: DiscoveryEvent) => void;
  /** Evaluate the file search alone when comparing fallback coverage. */
  categorySearch?: boolean;
};

export type BulkImageMatch = ImportProductImageProposal & {
  termsUrl?: string;
  attribution?: ImageAttribution;
  identityUrl?: string;
  imageUrl?: string;
};

const imageDownload = {
  headers: { "user-agent": headers["user-agent"] },
  timeoutMs: 10_000,
};

async function downloadCredited(
  url: string,
  credit: Omit<ImageAttribution, "modification">,
  origin: string,
  source: NonNullable<ImportProductImageProposal["source"]>,
  options: DiscoveryOptions,
  identityUrl = credit.sourceUrl
): Promise<BulkImageMatch | null> {
  const attribution = imageAttributionSchema.safeParse({
    ...credit,
    modification: "Resized, optimized and credited",
  });
  if (!attribution.success) {
    options.onEvent?.("licensing-rejected");
    return null;
  }
  const result = await validateAndNormalizeImage(
    {
      url,
      title: credit.title,
      sourceUrl: credit.sourceUrl,
      license: credit.license,
      source,
    },
    undefined,
    [origin],
    { ...imageDownload, signal: options.signal, onPhase: options.onPhase }
  );
  if (result.status === "IMAGE_FETCH_FAILED") {
    options.onEvent?.("download-failed");
    return null;
  }
  if (result.status !== "IMAGE_FOUND" || !result.dataBase64) {
    options.onEvent?.("processing-failed");
    return null;
  }
  const bytes = await creditProductImage(result.dataBase64, attribution.data);
  return {
    ...result,
    dataBase64: bytes.toString("base64"),
    attribution: attribution.data,
    identityUrl,
  };
}

async function matchCommons(
  product: ProductEvidence,
  pages: CommonsPage[],
  source: "commons" | "openverse",
  options: DiscoveryOptions,
  exactCategory = false
) {
  let hadDownloadFailure = false;
  let downloads = 0;
  await options.onPhase?.("validating");
  for (const page of pages) {
    const file = page.imageinfo?.[0];
    if (
      !file ||
      !["image/jpeg", "image/png", "image/webp"].includes(file.mime ?? "")
    )
      continue;
    options.onEvent?.("candidate");
    if (!exactDepiction(product, page, exactCategory)) {
      options.onEvent?.("identity-rejected");
      continue;
    }
    options.onEvent?.("identified");
    const credit = readCommonsCredit(page);
    if (!credit) {
      options.onEvent?.("licensing-rejected");
      continue;
    }
    if (file.size && file.size > IMPORT_IMAGE_SOURCE_MAX_BYTES) {
      options.onEvent?.("processing-failed");
      continue;
    }
    if (downloads++ >= 2) break;
    const match = await downloadCredited(
      file.url,
      credit,
      WIKIMEDIA_UPLOAD,
      source === "commons" ? "WIKIMEDIA_COMMONS" : "OPENVERSE",
      {
        ...options,
        onEvent: (event) => {
          if (event === "download-failed") hadDownloadFailure = true;
          options.onEvent?.(event);
        },
      }
    );
    if (match) return match;
  }
  if (hadDownloadFailure) throw new Error("Public image download unavailable.");
  return null;
}

export async function discoverBulkProductImage(
  product: ProductEvidence,
  source: "provided" | "commons" | "openverse",
  options: DiscoveryOptions = {}
): Promise<BulkImageMatch | null> {
  const row = { ...product, rowNumber: 1 };
  if (source === "provided") {
    const permissions = readPermissions(product);
    const ordered = [
      ...permissions.filter(
        (entry) =>
          entry.url === product.productUrl ||
          entry.url === product.productImageUrl
      ),
      ...permissions.filter(
        (entry) =>
          entry.url !== product.productUrl &&
          entry.url !== product.productImageUrl
      ),
    ];
    for (const entry of ordered.slice(0, 3)) {
      options.signal?.throwIfAborted();
      const result =
        entry.kind === "document"
          ? await validateAndNormalizeImage(
              {
                url: entry.url,
                sourceUrl: entry.url,
                license: entry.license,
                source: "SOURCE_DOCUMENT",
              },
              undefined,
              entry.origins,
              { signal: options.signal, onPhase: options.onPhase }
            )
          : await lookupProductPageImage(
              { ...row, productUrl: entry.url },
              undefined,
              undefined,
              {
                allowedOrigins: entry.origins,
                signal: options.signal,
                onPhase: options.onPhase,
                matchesProduct: (fields) => {
                  const brand = asExactName(fields.manufacturer ?? "");
                  const expectedBrand = asExactName(product.manufacturer ?? "");
                  const model = asExactName(fields.name ?? "");
                  const fullName = model.startsWith(brand + " ")
                    ? model
                    : brand + " " + model;
                  const expectedMpn = asExactName(
                    product.manufacturerPartNumber ?? ""
                  );
                  const actualMpn = asExactName(fields.mpn ?? "");
                  const expectedSku = asExactName(
                    product.supplierPartNumber ?? ""
                  );
                  const actualSku = asExactName(fields.sku ?? "");
                  return Boolean(
                    brand &&
                      brand === expectedBrand &&
                      model &&
                      matchesPublicImageTitle(
                        { ...product, manufacturerPartNumber: null },
                        fullName
                      ) &&
                      (!expectedMpn || expectedMpn === actualMpn) &&
                      (entry.url !== product.productUrl ||
                        !expectedSku ||
                        expectedSku === actualSku ||
                        expectedMpn === actualSku)
                  );
                },
              }
            );
      if (result?.status === "IMAGE_FETCH_FAILED")
        throw new Error("Permitted image source unavailable.");
      if (result?.status === "IMAGE_FOUND") {
        options.onEvent?.("identified");
        options.onEvent?.("candidate");
        return { ...result, license: entry.license, termsUrl: entry.termsUrl };
      }
    }
    options.signal?.throwIfAborted();
    const candidate = await findCatalogueImage(product);
    if (candidate) {
      options.onEvent?.("identified");
      options.onEvent?.("candidate");
      const match = await downloadCredited(
        candidate.url,
        candidate,
        "https://raw.githubusercontent.com",
        "MANUFACTURER_DOCUMENTATION",
        options
      );
      if (match) return match;
    }
    options.signal?.throwIfAborted();
    const artwork = await findLicensedIllustration(product);
    if (!artwork) return null;
    await options.onPhase?.("validating");
    options.onEvent?.("identified");
    options.onEvent?.("candidate");
    const { png, ...credit } = artwork;
    const attribution = imageAttributionSchema.parse({
      ...credit,
      modification: "Rasterized, resized and credited",
    });
    const result = await processStaffImportImageUpload(png, "image/png");
    if (!result.dataBase64) {
      options.onEvent?.("processing-failed");
      return null;
    }
    const bytes = await creditProductImage(result.dataBase64, attribution);
    return {
      ...result,
      dataBase64: bytes.toString("base64"),
      source: "MANUFACTURER_ILLUSTRATION",
      sourceName: credit.title,
      sourceUrl: credit.sourceUrl,
      license: credit.license,
      attribution,
      identityUrl: credit.sourceUrl,
    };
  }

  if (!hasSearchableIdentity(product) || product.title.length > 160)
    return null;
  // Supplier SKUs and other procurement metadata stay in Shelf.
  const query =
    buildProductSearchQueries({
      ...row,
      supplierPartNumber: null,
      manufacturerPartNumber: null,
    })[0] ?? product.title;
  if (!matchesPublicImageTitle(product, query)) return null;
  if (source === "openverse") {
    return matchCommons(
      product,
      await openversePages(query, options.signal),
      source,
      options
    );
  }
  const pages = await commonsPages(
    {
      generator: "search",
      gsrnamespace: "6",
      gsrlimit: "12",
      gsrsearch: '"' + query.replaceAll('"', "") + '"',
    },
    options.signal
  );
  const primary = await matchCommons(product, pages, source, options);
  if (primary || options.categorySearch === false) return primary;
  // Resolve the exact category title separately so category results never displace photos.
  await options.onPhase?.("searching");
  const members = await commonsPages(
    {
      generator: "categorymembers",
      gcmtitle: "Category:" + query,
      gcmtype: "file",
      gcmlimit: "12",
    },
    options.signal
  );
  return matchCommons(product, members, source, options, true);
}

export function isRetryableImageLookup(error: unknown) {
  const status =
    error instanceof ShelfError ? error.additionalData?.status : undefined;
  return typeof status !== "number" || status === 429 || status >= 500;
}
