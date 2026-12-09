import JSZip from "jszip";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { safeFetch } from "~/utils/ssrf.server";
import type * as ssrf from "~/utils/ssrf.server";
import { findLicensedIllustration } from "./bulk-image-illustrations.server";

// why: use a local publisher catalogue and archive instead of calling GitHub.
vi.mock("~/utils/ssrf.server", async (importOriginal) => ({
  ...(await importOriginal<typeof ssrf>()),
  safeFetch: vi.fn(),
}));

describe("publisher hardware illustrations", () => {
  it("uses the publisher's matching archive for the unsoldered SKU and rejects the pre-soldered variant", async () => {
    const path = "XIAO Boards/Seeed Studio XIAO nRF52840(Sense).fzpz";
    const files = new JSZip();
    files.file(
      "part.sense.fzp",
      '<module><title>XIAO nRF52840 Sense</title><author>Example Designer</author><views><breadboardView><layers image="breadboard/sense.svg"/></breadboardView></views></module>'
    );
    files.file(
      "svg.breadboard.sense.svg",
      '<svg viewBox="0 0 2 1"><rect width="2" height="1" fill="#222"/></svg>'
    );
    vi.mocked(safeFetch)
      .mockResolvedValueOnce({
        contentType: "application/json",
        buffer: Buffer.from(
          JSON.stringify({
            sha: "1".repeat(40),
            truncated: false,
            tree: [{ type: "blob", path }],
          })
        ),
      })
      .mockResolvedValue({
        contentType: "application/octet-stream",
        buffer: await files.generateAsync({ type: "nodebuffer" }),
      });

    const product = {
      title: "XIAO nRF52840 Sense",
      manufacturer: "Seeed Studio",
    };
    const exact = await findLicensedIllustration({
      ...product,
      manufacturerPartNumber: "102010469",
    });
    expect(exact).toMatchObject({
      author: "Seeed Studio · Example Designer",
      license: "CC BY-SA 4.0",
    });
    expect(await sharp(exact!.png).metadata()).toMatchObject({ format: "png" });
    await expect(
      findLicensedIllustration({
        ...product,
        manufacturerPartNumber: "102010632",
      })
    ).resolves.toBeNull();
    await expect(
      findLicensedIllustration({
        ...product,
        title: "XIAO nRF52840",
        manufacturerPartNumber: "102010631",
      })
    ).resolves.toBeNull();
  });
});
