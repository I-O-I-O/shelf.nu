import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  rasterizeProductIllustration,
  sanitizeProductIllustration,
} from "./bulk-image-vector.server";

function drawing(contents: string) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 1">${contents}</svg>`;
}

describe("licensed hardware artwork", () => {
  it("renders a bounded raster from local drawing primitives", async () => {
    const png = await rasterizeProductIllustration(
      drawing(
        "<g>".repeat(51) +
          '<rect width="2" height="1" style="fill:#050"/>' +
          "</g>".repeat(51)
      )
    );
    expect(await sharp(png).metadata()).toMatchObject({
      format: "png",
      width: 640,
      height: 320,
    });
  });

  it.each([
    '<image href="https://invalid.test/image.png"/>',
    '<g onload="alert(1)"/>',
    '<rect width="2" fill="url(https://invalid.test/paint.svg)"/>',
    "<script>malicious()</script>",
    "<foreignObject><p>HTML</p></foreignObject>",
    '<?xml-stylesheet href="sheet.css"?>',
  ])("rejects active, document or remote markup %s", (markup) => {
    expect(() => sanitizeProductIllustration(drawing(markup))).toThrow();
  });

  it("rejects entity declarations and invalid canvases", () => {
    expect(() =>
      sanitizeProductIllustration(
        '<!DOCTYPE svg [<!ENTITY x "test">]>' + drawing("&x;")
      )
    ).toThrow();
    expect(() =>
      sanitizeProductIllustration('<svg viewBox="0 0 1 -2"/>')
    ).toThrow();
  });
});
