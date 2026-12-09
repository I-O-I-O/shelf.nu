import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";
import { safeFetch } from "~/utils/ssrf.server";
import type * as ssrf from "~/utils/ssrf.server";
import {
  discoverBulkProductImage,
  hasSearchableIdentity,
  matchesPublicImageTitle,
} from "./bulk-image-discovery.server";
import { exactProductKey } from "./bulk-image-inventory.server";

// why: exercise the real catalogue parser and image optimizer without calling an external host.
vi.mock("~/utils/ssrf.server", async (importOriginal) => ({
  ...(await importOriginal<typeof ssrf>()),
  safeFetch: vi.fn(),
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe("bulk product image identity", () => {
  const seeed = {
    manufacturer: "Seeed Studio",
    title: "XIAO ESP32-S3 Sense",
    manufacturerPartNumber: "113991115",
  };

  it("requires the exact model and rejects closely named variants", () => {
    expect(
      matchesPublicImageTitle(
        seeed,
        "File:Seeed Studio XIAO ESP32-S3 Sense - Front.jpg"
      )
    ).toBe(true);
    expect(
      matchesPublicImageTitle(seeed, "File:Seeed Studio XIAO ESP32-S3.jpg")
    ).toBe(false);
    expect(
      matchesPublicImageTitle(
        seeed,
        "File:Seeed Studio XIAO ESP32-S3 Sense clone.jpg"
      )
    ).toBe(false);
    expect(
      matchesPublicImageTitle(
        { manufacturer: "Prusa", title: "i3 MK3S+" },
        "Prusa i3 MK3S.jpg"
      )
    ).toBe(false);
  });

  it("accepts a legacy title only when it contains a model code and matches the entire file name", () => {
    const meter = { title: "Fluke 87V" };
    expect(hasSearchableIdentity(meter)).toBe(true);
    expect(matchesPublicImageTitle(meter, "File:Fluke 87V - Front.jpg")).toBe(
      true
    );
    expect(matchesPublicImageTitle(meter, "File:Fluke 87V Max.jpg")).toBe(
      false
    );
    expect(hasSearchableIdentity({ title: "Digital multimeter" })).toBe(false);
  });

  it("deduplicates equivalent manufacturer part numbers and scopes supplier SKUs", () => {
    expect(
      exactProductKey({ ...seeed, title: "Seeed Studio XIAO ESP32-S3 Sense" })
    ).toBe(exactProductKey(seeed));
    expect(
      exactProductKey({ ...seeed, manufacturerPartNumber: "113991114" })
    ).not.toBe(exactProductKey(seeed));
    const supplier = {
      title: "Encoder",
      supplierName: "Supplier A",
      supplierPartNumber: "EC11",
    };
    expect(exactProductKey(supplier)).not.toBe(
      exactProductKey({ ...supplier, supplierName: "Supplier B" })
    );
  });
});

describe("permitted catalogue discovery", () => {
  const product = {
    manufacturer: "Example Instruments",
    title: "Meter X100",
    manufacturerPartNumber: "X100",
    productUrl: "https://manufacturer.example/products/x100",
  };
  const entry = {
    kind: "catalogue-origin",
    pageOrigin: "https://manufacturer.example",
    origins: [
      "https://manufacturer.example",
      "https://images.manufacturer.example",
    ],
    license: "Workspace reuse grant",
    termsUrl: "https://manufacturer.example/terms",
  };

  function productPage(name: string) {
    return {
      contentType: "text/html",
      buffer: Buffer.from(
        `<script type="application/ld+json">${JSON.stringify({
          "@type": "Product",
          name,
          brand: product.manufacturer,
          mpn: product.manufacturerPartNumber,
          image: "https://images.manufacturer.example/x100.png",
        })}</script>`
      ),
    };
  }

  it("uses a single origin grant for a known URL and retains the grant", async () => {
    vi.stubEnv("IOIO_BULK_IMAGE_PERMISSIONS", JSON.stringify([entry]));
    const image = await sharp({
      create: { width: 128, height: 128, channels: 3, background: "#cccccc" },
    })
      .png()
      .toBuffer();
    vi.mocked(safeFetch)
      .mockResolvedValueOnce(productPage("Meter X100"))
      .mockResolvedValueOnce({ contentType: "image/png", buffer: image });

    await expect(
      discoverBulkProductImage(product, "provided")
    ).resolves.toMatchObject({
      status: "IMAGE_FOUND",
      sourceUrl: product.productUrl,
      license: entry.license,
      termsUrl: entry.termsUrl,
      mimeType: "image/webp",
    });
    expect(safeFetch).toHaveBeenLastCalledWith(
      "https://images.manufacturer.example/x100.png",
      expect.objectContaining({ allowedOrigins: entry.origins })
    );
  });

  it("rejects a conflicting model before fetching the image", async () => {
    vi.stubEnv("IOIO_BULK_IMAGE_PERMISSIONS", JSON.stringify([entry]));
    vi.mocked(safeFetch).mockResolvedValueOnce(productPage("Meter X100 Max"));
    await expect(
      discoverBulkProductImage(product, "provided")
    ).resolves.toBeNull();
    expect(safeFetch).toHaveBeenCalledTimes(1);
  });
});

describe("Commons product verification", () => {
  const product = { manufacturer: "Fluke", title: "87V" };
  const host = "https://upload.wikimedia.org";
  const file = {
    title: "File:Fluke87-V Multimeter.jpg",
    ns: 6,
    index: 1,
    imageinfo: [
      {
        url: host + "/test.jpg",
        descriptionurl:
          "https://commons.wikimedia.org/wiki/File:Fluke87-V_Multimeter.jpg",
        mime: "image/png",
        extmetadata: {
          Artist: {
            value: '<a href="https://example.test/">Test &amp; Author</a>',
          },
          Credit: { value: "Own work" },
          License: { value: "cc-by-sa-4.0" },
          LicenseUrl: {
            value: "https://creativecommons.org/licenses/by-sa/4.0",
          },
          ImageDescription: { value: "Fluke 87-V multimeter, front view." },
        },
      },
    ],
  };

  function result(pages: unknown[]) {
    return {
      contentType: "application/json",
      buffer: Buffer.from(JSON.stringify({ query: { pages } })),
    };
  }

  it("accepts independent exact-model evidence and retains the author, source and modification", async () => {
    const png = await sharp({
      create: { width: 128, height: 128, channels: 3, background: "#cccccc" },
    })
      .png()
      .toBuffer();
    vi.mocked(safeFetch)
      .mockResolvedValueOnce(result([file]))
      .mockResolvedValueOnce({ contentType: "image/png", buffer: png });
    const match = await discoverBulkProductImage(product, "commons");
    expect(match?.attribution).toMatchObject({
      author: "Test & Author",
      license: "CC BY-SA 4.0",
      modification: "Resized, optimized and credited",
      sourceUrl: file.imageinfo[0].descriptionurl,
    });
    const credited = await sharp(
      Buffer.from(match?.dataBase64 ?? "", "base64")
    ).metadata();
    expect(credited.format).toBe("webp");
    expect(credited.height).toBeGreaterThan(128);
    expect(safeFetch).toHaveBeenLastCalledWith(
      file.imageinfo[0].url,
      expect.objectContaining({
        allowedOrigins: [host],
      })
    );
  });

  it.each([
    {
      title: "File:Fluke 87V Max.jpg",
      description: "Fluke 87V Max multimeter.",
      license: "cc-by-sa-4.0",
    },
    {
      title: "File:Fluke 87V clone.jpg",
      description: "Fluke 87V clone.",
      license: "cc-by-sa-4.0",
    },
    {
      title: file.title,
      description: "Taken with a Canon camera.",
      license: "cc-by-sa-4.0",
    },
    { title: file.title, description: "Fluke 87V", license: "cc-by-nc-4.0" },
  ])(
    "rejects $title with $license and $description before image retrieval",
    async ({ title, description, license }) => {
      vi.mocked(safeFetch).mockResolvedValueOnce(
        result([
          {
            ...file,
            title,
            imageinfo: [
              {
                ...file.imageinfo[0],
                extmetadata: {
                  ...file.imageinfo[0].extmetadata,
                  License: { value: license },
                  ImageDescription: { value: description },
                },
              },
            ],
          },
        ])
      );
      await expect(
        discoverBulkProductImage(product, "commons", { categorySearch: false })
      ).resolves.toBeNull();
      expect(safeFetch).toHaveBeenCalledTimes(1);
    }
  );

  it("requires the supplied variant SKU when the photo could show a different variant", async () => {
    vi.mocked(safeFetch).mockResolvedValueOnce(result([file]));
    await expect(
      discoverBulkProductImage(
        {
          ...product,
          manufacturerPartNumber: "87V-MAX",
        },
        "commons",
        { categorySearch: false }
      )
    ).resolves.toBeNull();
    expect(safeFetch).toHaveBeenCalledTimes(1);
  });

  it("rejects bytes that claim to be a raster but contain active content", async () => {
    const events: string[] = [];
    vi.mocked(safeFetch)
      .mockResolvedValueOnce(result([file]))
      .mockResolvedValueOnce({
        contentType: "image/png",
        buffer: Buffer.from(
          '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
        ),
      });
    await expect(
      discoverBulkProductImage(product, "commons", {
        categorySearch: false,
        onEvent: (event) => events.push(event),
      })
    ).resolves.toBeNull();
    expect(events).toContain("processing-failed");
  });
});
