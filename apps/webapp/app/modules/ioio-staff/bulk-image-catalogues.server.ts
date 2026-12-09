import { z } from "zod";
import { safeFetch } from "~/utils/ssrf.server";
import type { ProductEvidence } from "./bulk-image-discovery.server";

const RAW = "https://raw.githubusercontent.com";
const API = "https://api.github.com";
const GITHUB = "https://github.com";
const headers = {
  "user-agent": "IOIO-Shelf/1.0 (https://github.com/I-O-I-O/shelf.nu)",
};
const CATALOGUE_CACHE_MS = 24 * 60 * 60_000;

type CatalogueImage = {
  title: string;
  url: string;
  sourceUrl: string;
  author: string;
  license: string;
  licenseUrl: string;
};

const indexSchema = z.object({
  sha: z.string().regex(/^[a-f0-9]{40}$/),
  truncated: z.literal(false),
  tree: z.array(z.object({ path: z.string(), type: z.string() })),
});

async function fetchIndex(repo: string, branch: string) {
  const response = await safeFetch(
    `${API}/repos/${repo}/git/trees/${branch}?recursive=1`,
    {
      maxBytes: 12 * 1024 * 1024,
      timeoutMs: 15_000,
      allowedOrigins: [API],
      headers,
    }
  );
  const index = indexSchema.parse(JSON.parse(response.buffer.toString("utf8")));
  return {
    sha: index.sha,
    paths: new Set(
      index.tree.filter((item) => item.type === "blob").map((item) => item.path)
    ),
  };
}

const indexes = new Map<
  string,
  {
    expires: number;
    index: Promise<Awaited<ReturnType<typeof fetchIndex>>>;
  }
>();

export function catalogueIndex(repo: string, branch: string) {
  const current = indexes.get(repo);
  if (current && current.expires > Date.now()) return current.index;
  const index = fetchIndex(repo, branch).catch((cause: unknown) => {
    indexes.delete(repo);
    throw cause;
  });
  indexes.set(repo, { index, expires: Date.now() + CATALOGUE_CACHE_MS });
  return index;
}

function modelKey(value: string) {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\brev(?:ision)?[ .-]*(\d+)/g, "r$1")
    .replace(/\+/g, " plus ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function assetUrl(
  origin: string,
  repo: string,
  sha: string,
  path: string
) {
  const file = path.split("/").map(encodeURIComponent).join("/");
  return origin === RAW
    ? `${origin}/${repo}/${sha}/${file}`
    : `${origin}/${repo}/blob/${sha}/${file}`;
}

async function arduinoImage(
  product: ProductEvidence
): Promise<CatalogueImage | null> {
  const repo = "arduino/docs-content";
  const givenName = modelKey(product.title).replace(/^arduino /, "");
  const mpn = product.manufacturerPartNumber?.trim().toUpperCase();
  const { sha, paths } = await catalogueIndex(repo, "main");
  const matches = [...paths].filter((path) => {
    const board =
      /^(content\/hardware\/[\w-]+\/(?:boards|accessories|shields|carriers|maker)\/([\w-]+))\/product\.md$/.exec(
        path
      );
    if (!board) return false;
    return (
      modelKey(board[2]) === givenName ||
      Boolean(
        mpn &&
          /^[A-Z0-9-]+$/.test(mpn) &&
          paths.has(`${board[1]}/downloads/${mpn}-schematics.pdf`)
      )
    );
  });
  if (matches.length !== 1) return null;
  const metadataPath = matches[0];
  const base = metadataPath.slice(0, -"product.md".length);
  const imagePath = ["png", "jpg", "jpeg"]
    .map((extension) => `${base}datasheet/assets/featured.${extension}`)
    .find((path) => paths.has(path));
  if (!imagePath) return null;

  const response = await safeFetch(assetUrl(RAW, repo, sha, metadataPath), {
    maxBytes: 32_768,
    timeoutMs: 8_000,
    headers,
    allowedOrigins: [RAW],
  });
  const frontmatter = /^---\r?\n([\s\S]+?)\r?\n---/.exec(
    response.buffer.toString("utf8")
  )?.[1];
  if (!frontmatter) return null;
  const title = /^title:\s*([^\r\n]+)$/m
    .exec(frontmatter)?.[1]
    ?.replaceAll(/['"]/g, "")
    .trim();
  const skus =
    /^sku:\s*\[([^\]]+)\]/m
      .exec(frontmatter)?.[1]
      ?.match(/[A-Z]{1,5}[0-9]{4,8}/g) ?? [];
  if (!title || modelKey(title).replace(/^arduino /, "") !== givenName)
    return null;
  // A shared catalogue hero does not identify a specific SKU in a multi-SKU family.
  if (mpn && (skus.length !== 1 || skus[0] !== mpn)) return null;

  return {
    title: `Arduino ${title.replace(/^Arduino\s+/i, "")}`,
    url: assetUrl(RAW, repo, sha, imagePath),
    sourceUrl: assetUrl(GITHUB, repo, sha, imagePath),
    author: "Arduino documentation contributors",
    license: "CC BY-SA 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
  };
}

let espressifCatalogue:
  | { expires: number; contents: Promise<string> }
  | undefined;

async function espressifImage(
  product: ProductEvidence
): Promise<CatalogueImage | null> {
  // The README describes model families; a stock SKU can specify a module or revision.
  if (product.manufacturerPartNumber) return null;
  const repo = "espressif/esp-dev-kits";
  const { sha, paths } = await catalogueIndex(repo, "master");
  if (!paths.has("README.md")) return null;
  if (!espressifCatalogue || espressifCatalogue.expires < Date.now()) {
    espressifCatalogue = {
      expires: Date.now() + CATALOGUE_CACHE_MS,
      contents: safeFetch(assetUrl(RAW, repo, sha, "README.md"), {
        maxBytes: 128 * 1024,
        timeoutMs: 8_000,
        headers,
        allowedOrigins: [RAW],
      })
        .then(({ buffer }) => buffer.toString("utf8"))
        .catch((cause: unknown) => {
          espressifCatalogue = undefined;
          throw cause;
        }),
    };
  }
  const contents = await espressifCatalogue.contents;
  const givenName = modelKey(product.title).replace(/^espressif /, "");
  const matches = [
    ...contents.matchAll(
      /^\|\s*\[([^\]]+)\]\(https:\/\/docs\.espressif\.com\/[^)]+\)\s*\|\s*\[<img src="(docs\/_static\/[\w./-]+\.(?:png|jpe?g))"\s+alt\s*=\s*"([^"]+)"/gim
    ),
  ].filter(
    ([, label, path, alt]) =>
      modelKey(label) === givenName &&
      modelKey(alt.replace(/\.(?:png|jpe?g)$/i, "")) === givenName &&
      paths.has(path)
  );
  if (matches.length !== 1) return null;
  const [, title, path] = matches[0];
  return {
    title,
    url: assetUrl(RAW, repo, sha, path),
    sourceUrl: assetUrl(GITHUB, repo, sha, path),
    author: "Espressif Systems",
    license: "CC BY-SA 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
  };
}

export function findCatalogueImage(product: ProductEvidence) {
  const manufacturer =
    product.manufacturer ??
    /^(Arduino|Espressif(?: Systems)?|Raspberry Pi)\b/i.exec(
      product.title
    )?.[1] ??
    "";
  if (modelKey(manufacturer) === "arduino") return arduinoImage(product);
  if (modelKey(manufacturer) === "raspberry pi")
    return raspberryPiImage(product);
  if (["espressif", "espressif systems"].includes(modelKey(manufacturer)))
    return espressifImage(product);
  return Promise.resolve(null);
}

/** Individual board photographs from the licensed Raspberry Pi documentation.
 * The wireless and header variants have separate verified assets and part IDs. */
const picoProducts = new Map([
  ["pico", ["pico.png", "SC0915"]],
  ["pico h", ["pico-h.png", "SC0917"]],
  ["pico w", ["pico-w.png", "SC0918"]],
  ["pico 2", ["pico-2.png", "SC1631"]],
  ["pico 2 w", ["pico-2-w.png", "SC1633"]],
]);

async function raspberryPiImage(
  product: ProductEvidence
): Promise<CatalogueImage | null> {
  const name = modelKey(product.title).replace(/^raspberry pi /, "");
  const selected = picoProducts.get(name);
  const mpn = product.manufacturerPartNumber?.trim().toUpperCase();
  if (!selected || (mpn && mpn !== selected[1])) return null;
  const repo = "raspberrypi/documentation";
  const { sha, paths } = await catalogueIndex(repo, "master");
  const file = `documentation/asciidoc/computers/raspberry-pi/images/${selected[0]}`;
  if (!paths.has(file)) return null;
  return {
    title: `Raspberry Pi ${product.title.replace(/^Raspberry Pi\s+/i, "")}`,
    author: "Raspberry Pi documentation contributors",
    url: assetUrl(RAW, repo, sha, file),
    sourceUrl: assetUrl(GITHUB, repo, sha, file),
    license: "CC BY-SA 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
  };
}
