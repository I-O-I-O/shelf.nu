import JSZip from "jszip";
import type { JSZipObject } from "jszip";
import { SaxesParser } from "saxes";
import { safeFetch } from "~/utils/ssrf.server";
import { assetUrl, catalogueIndex } from "./bulk-image-catalogues.server";
import type { ProductEvidence } from "./bulk-image-discovery.server";
import { rasterizeProductIllustration } from "./bulk-image-vector.server";

const RAW = "https://raw.githubusercontent.com";
const GITHUB = "https://github.com";
const MAX_PART_BYTES = 110 * 1024;
const MAX_ARCHIVE_BYTES = 384 * 1024;
const MAX_SVG_BYTES = 512 * 1024;

const libraries = {
  adafruit: {
    repo: "adafruit/Fritzing-Library",
    branch: "master",
    folders: /^parts\/[^/]+\.fzpz$/i,
    creator: "Adafruit Industries",
    version: "3.0",
  },
  seeed: {
    repo: "Seeed-Studio/fritzing_parts",
    branch: "master",
    folders:
      /^(?:XIAO Boards|XIAO Accessories|Grove parts|Module parts)\/[^/]+\.fzpz$/i,
    creator: "Seeed Studio",
    version: "4.0",
  },
} as const;

// Unsoldered SKUs in the manufacturer catalogue. The parts library draws
// castellated boards without installed headers.
const seeedSku = new Map([
  ["xiaoesp32s3", "113991114"],
  ["xiaoesp32s3sense", "113991115"],
  ["xiaonrf52840", "102010448"],
  ["xiaonrf52840sense", "102010469"],
]);

function partKey(value: string) {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/^(?:adafruit|seeed studio|seeedstudio)\s+/, "")
    .replace(/\+|\bplus\b/g, "plus")
    .replace(/^esp32[- ]s3 feather$/, "feather esp32 s3")
    .replace(/[^a-z0-9]/g, "");
}

function readArchiveText(entry: JSZipObject, limit: number) {
  return new Promise<string>((resolve, reject) => {
    let total = 0;
    const chunks: Buffer[] = [];
    const stream = entry.nodeStream("nodebuffer");
    stream
      .on("data", (chunk: Uint8Array) => {
        total += chunk.byteLength;
        if (total > limit) {
          stream.pause();
          reject(new Error("Illustration archive entry exceeds size limit."));
          return;
        }
        chunks.push(Buffer.from(chunk));
      })
      .on("error", reject)
      .on("end", () => resolve(Buffer.concat(chunks).toString("utf8")))
      .resume();
  });
}

function readPart(xml: string) {
  const values = {
    title: "",
    author: "",
    partNumber: "",
    chip: "",
    image: "",
  };
  const path: string[] = [];
  let property = "";
  const parser = new SaxesParser();
  parser.on("doctype", () => {
    throw new Error("Unsupported part document type.");
  });
  parser.on("opentag", ({ name, attributes }) => {
    path.push(name);
    if (path.length > 40)
      throw new Error("Part metadata exceeds nesting limit.");
    if (name === "property") property = attributes.name ?? "";
    if (path.join("/") === "module/views/breadboardView/layers")
      values.image = attributes.image ?? "";
  });
  parser.on("text", (text) => {
    const at = path.join("/");
    if (at === "module/title") values.title += text;
    if (at === "module/author") values.author += text;
    if (at === "module/properties/property" && property === "chip label")
      values.chip += text;
    if (
      at === "module/properties/property" &&
      ["mpn", "part number"].includes(property)
    )
      values.partNumber += " " + text;
  });
  parser.on("closetag", () => {
    path.pop();
  });
  parser.write(xml).close();
  return values;
}

function identifiesPart(
  product: ProductEvidence,
  title: string,
  part: ReturnType<typeof readPart>,
  library: keyof typeof libraries
) {
  const candidate = partKey(part.title.trim());
  const officialSenseSpelling =
    library === "seeed" &&
    title === "xiaoesp32s3sense" &&
    candidate === "xiaoesp32s3sence" &&
    partKey(part.chip.trim()) === "esp32s3sense";
  if (candidate !== title && !officialSenseSpelling) return false;
  const mpn = product.manufacturerPartNumber?.trim();
  if (!mpn) return true;
  if (library === "seeed" && seeedSku.has(title))
    return seeedSku.get(title) === mpn;
  return part.partNumber
    .toUpperCase()
    .split(/[^A-Z0-9-]+/)
    .includes(mpn.toUpperCase());
}

export async function findLicensedIllustration(product: ProductEvidence) {
  const manufacturer =
    product.manufacturer?.trim().toLowerCase() ??
    /^(Adafruit|Seeed Studio)\b/i.exec(product.title)?.[1]?.toLowerCase();
  const key =
    manufacturer === "adafruit"
      ? "adafruit"
      : manufacturer === "seeed studio"
      ? "seeed"
      : null;
  if (!key) return null;
  const library = libraries[key];
  const title = partKey(product.title);
  if (!title || title.length > 100) return null;
  const { sha, paths } = await catalogueIndex(library.repo, library.branch);
  const archives = [...paths].filter(
    (path) =>
      library.folders.test(path) &&
      partKey(path.slice(path.lastIndexOf("/") + 1, -".fzpz".length).trim()) ===
        title
  );
  if (archives.length !== 1) return null;
  const archivePath = archives[0];
  const { buffer } = await safeFetch(
    assetUrl(RAW, library.repo, sha, archivePath),
    {
      allowedOrigins: [RAW],
      maxBytes: MAX_ARCHIVE_BYTES,
      timeoutMs: 10_000,
    }
  );
  const archive = await JSZip.loadAsync(buffer);
  const files = Object.values(archive.files).filter((entry) => !entry.dir);
  if (files.length > 20)
    throw new Error("Illustration archive has too many entries.");
  const parts = files.filter((entry) =>
    /^part\.[^/\\]+\.fzp$/i.test(entry.name)
  );
  if (parts.length !== 1) return null;
  const part = readPart(await readArchiveText(parts[0], MAX_PART_BYTES));
  if (!identifiesPart(product, title, part, key)) return null;
  const image = /^breadboard\/([\w .()-]+\.svg)$/i.exec(part.image)?.[1];
  if (!image) return null;
  const svg = archive.file("svg.breadboard." + image);
  if (!svg || (svg.unsafeOriginalName && svg.unsafeOriginalName !== svg.name))
    return null;
  return {
    png: await rasterizeProductIllustration(
      await readArchiveText(svg, MAX_SVG_BYTES)
    ),
    sourceUrl: assetUrl(GITHUB, library.repo, sha, archivePath),
    title: product.title,
    author: `${library.creator}${
      part.author.trim() ? " · " + part.author.trim() : ""
    }`,
    license: `CC BY-SA ${library.version}`,
    licenseUrl: `https://creativecommons.org/licenses/by-sa/${library.version}/`,
  };
}
