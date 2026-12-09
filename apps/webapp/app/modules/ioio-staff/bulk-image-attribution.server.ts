import sharp from "sharp";
import { z } from "zod";

export const imageAttributionSchema = z.object({
  title: z.string().min(1).max(200),
  author: z.string().min(1).max(160),
  sourceUrl: z.string().url(),
  license: z.string().min(1).max(40),
  licenseUrl: z.string().url(),
  modification: z.enum([
    "Resized, optimized and credited",
    "Rasterized, resized and credited",
  ]),
});

export type ImageAttribution = z.infer<typeof imageAttributionSchema>;

function xmlText(value: string) {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&apos;",
      })[character]!
  );
}

/** Keep credit on the exported image as well as in the discovery ledger. */
export async function creditProductImage(
  dataBase64: string,
  credit: ImageAttribution
) {
  const width = 640;
  const { data: image, info } = await sharp(Buffer.from(dataBase64, "base64"))
    .resize({ width, height: 640, fit: "inside", withoutEnlargement: true })
    .toBuffer({ resolveWithObject: true });
  const creditLines = [
    credit.title,
    `${credit.author} · ${credit.license}`,
    credit.sourceUrl,
    `${credit.licenseUrl} · ${credit.modification}`,
  ].flatMap((line) =>
    Array.from(line.matchAll(/.{1,78}/gu), (part) => part[0])
  );
  const height = info.height + 16 + creditLines.length * 17;
  const footer = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${creditLines
      .map(
        (line, index) =>
          `<text x="10" y="${
            info.height + 16 + index * 17
          }" font-family="sans-serif" font-size="12" fill="#222">${xmlText(
            line
          )}</text>`
      )
      .join("")}</svg>`
  );
  return sharp({
    create: { width, height, channels: 3, background: "#ffffff" },
  })
    .composite([
      { input: image, left: Math.floor((width - info.width) / 2), top: 0 },
      { input: footer, left: 0, top: 0 },
    ])
    .webp({ quality: 82 })
    .toBuffer();
}
