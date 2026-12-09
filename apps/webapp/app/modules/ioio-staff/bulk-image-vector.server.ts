import { SaxesParser } from "saxes";
import sharp from "sharp";

const tags = new Set(
  "svg g defs path rect circle ellipse line polyline polygon text tspan linearGradient radialGradient stop clipPath".split(
    " "
  )
);
const metadata = new Set(["desc", "title", "metadata"]);
const attributes = new Set(
  "id x y x1 y1 x2 y2 cx cy r rx ry width height d points viewBox preserveAspectRatio transform fill fill-rule fill-opacity stroke stroke-width stroke-linecap stroke-linejoin stroke-opacity stroke-dasharray stroke-dashoffset stroke-miterlimit opacity clip-rule clip-path font-family font-weight font-style font-size text-anchor letter-spacing dominant-baseline offset stop-color stop-opacity gradientUnits gradientTransform spreadMethod fx fy fr display visibility vector-effect".split(
    " "
  )
);
const presentation = new Set(
  "fill fill-rule fill-opacity stroke stroke-width stroke-linecap stroke-linejoin stroke-opacity stroke-dasharray stroke-dashoffset stroke-miterlimit opacity clip-rule clip-path font-family font-weight font-style font-size text-anchor letter-spacing dominant-baseline stop-color stop-opacity display visibility".split(
    " "
  )
);

function escapeXml(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function safeValue(value: string) {
  const localPaint = /^url\(#[\w.-]{1,120}\)$/;
  if (
    !value ||
    // eslint-disable-next-line no-control-regex -- reject control characters in serialized SVG values.
    /[<>\u0000-\u0008]/.test(value) ||
    /(?:[a-z][a-z\d+.-]*:|\\|@import)/i.test(value) ||
    (/url\s*\(/i.test(value) && !localPaint.test(value))
  ) {
    throw new Error("Unsupported SVG attribute.");
  }
  return value;
}

/** Rebuild a bounded SVG out of drawing primitives. Never rasterize received XML. */
export function sanitizeProductIllustration(xml: string) {
  if (Buffer.byteLength(xml) > 512 * 1024)
    throw new Error("SVG exceeds size limit.");
  const output: string[] = [];
  let depth = 0;
  let metadataDepth = 0;
  let elements = 0;
  const emptyGroupDepths = new Set<number>();
  const parser = new SaxesParser();
  const fail = () => {
    throw new Error("Unsupported SVG markup.");
  };
  parser.on("doctype", fail);
  parser.on("processinginstruction", fail);
  parser.on("opentag", ({ name, attributes: values }) => {
    if (++depth > 64 || ++elements > 6_000) fail();
    if (metadataDepth || metadata.has(name)) {
      if (!metadataDepth) metadataDepth = depth;
      return;
    }
    if (
      !tags.has(name) ||
      (depth === 1 && name !== "svg") ||
      (depth !== 1 && name === "svg")
    )
      fail();
    const pairs = new Map<string, string>();
    for (const [key, value] of Object.entries(values)) {
      if (/^on/i.test(key) || /(?:^|:)href$/i.test(key) || key === "xml:base")
        fail();
      if (attributes.has(key) && value) pairs.set(key, safeValue(value));
    }
    for (const declaration of (values.style ?? "").split(";")) {
      const [key, value] = declaration
        .split(":", 2)
        .map((token) => token.trim());
      if (key && presentation.has(key) && value)
        pairs.set(key, safeValue(value));
      else if (/url\s*\(|@import/i.test(declaration)) fail();
    }
    if (depth === 1) {
      const viewBox = values.viewBox
        ?.trim()
        .split(/[\s,]+/)
        .map(Number);
      if (
        !viewBox ||
        viewBox.length !== 4 ||
        viewBox.some(
          (number) => !Number.isFinite(number) || Math.abs(number) > 100_000
        ) ||
        viewBox[2] <= 0 ||
        viewBox[3] <= 0
      )
        throw new Error("Illustration has no bounded canvas.");
      const scale = 640 / Math.max(viewBox[2], viewBox[3]);
      pairs.set("width", String(Math.max(1, Math.round(viewBox[2] * scale))));
      pairs.set("height", String(Math.max(1, Math.round(viewBox[3] * scale))));
      pairs.set("xmlns", "http://www.w3.org/2000/svg");
    }
    // A group with no retained attributes has no effect on the drawing.
    if (name === "g" && !pairs.size) {
      emptyGroupDepths.add(depth);
      return;
    }
    output.push(
      `<${name}${[...pairs]
        .map(([key, value]) => ` ${key}="${escapeXml(value)}"`)
        .join("")}>`
    );
  });
  parser.on("text", (value) => {
    if (!metadataDepth) output.push(escapeXml(value));
  });
  parser.on("closetag", ({ name }) => {
    if (metadataDepth === depth) metadataDepth = 0;
    else if (!metadataDepth && !emptyGroupDepths.delete(depth))
      output.push(`</${name}>`);
    depth--;
  });
  parser.write(xml).close();
  if (!output.length) throw new Error("Empty artwork.");
  return output.join("");
}

export async function rasterizeProductIllustration(svg: string) {
  const safeSvg = sanitizeProductIllustration(svg);
  return sharp(Buffer.from(safeSvg), { limitInputPixels: 640 * 640 })
    .flatten({ background: "#ffffff" })
    .png()
    .toBuffer();
}
