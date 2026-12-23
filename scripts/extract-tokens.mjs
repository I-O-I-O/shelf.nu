#!/usr/bin/env node
/**
 * Extracts design tokens from apps/webapp/tailwind.config.ts,
 * apps/webapp/app/config/ioio-brand.ts, apps/webapp/app/utils/badge-colors.ts,
 * and apps/webapp/app/styles/*.css and writes a W3C / Tokens Studio compatible
 * JSON file to design-system/design-tokens.json.
 *
 * Usage: node scripts/extract-tokens.mjs
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const brandPath = path.join(rootDir, "apps/webapp/app/config/ioio-brand.ts");
const tailwindPath = path.join(rootDir, "apps/webapp/tailwind.config.ts");
const badgeColorsPath = path.join(rootDir, "apps/webapp/app/utils/badge-colors.ts");
const globalCssPath = path.join(rootDir, "apps/webapp/app/styles/global.css");
const labelsCssPath = path.join(rootDir, "apps/webapp/app/styles/ioio-labels.css");
const outPath = path.join(rootDir, "design-system/design-tokens.json");

function extractHexBlock(source, key) {
  const regex = new RegExp(`${key}\\s*[:=]\\s*\\{([^}]*)\\}`, "m");
  const match = source.match(regex);
  if (!match) return {};
  const result = {};
  const entryRegex = /["']?([a-zA-Z0-9-]+)["']?\s*:\s*["'](#[0-9A-Fa-f]{3,8})["']/g;
  let m;
  while ((m = entryRegex.exec(match[1])) !== null) {
    result[m[1]] = { $value: m[2].toUpperCase(), $type: "color" };
  }
  return result;
}

function extractBadgeColors(source) {
  const result = {};
  const toneRegex = /([a-z]+)\s*:\s*\{[\s\S]*?bg:\s*["'](#[0-9A-Fa-f]{3,8})["'][\s\S]*?text:\s*["'](#[0-9A-Fa-f]{3,8})["'][\s\S]*?\}/g;
  let m;
  while ((m = toneRegex.exec(source)) !== null) {
    const [, tone, bg, text] = m;
    result[`${tone}-bg`] = { $value: bg.toUpperCase(), $type: "color" };
    result[`${tone}-text`] = { $value: text.toUpperCase(), $type: "color" };
  }
  return result;
}

function extractCssVar(source, varName) {
  const regex = new RegExp(`${varName}\\s*:\\s*([^;]+);`);
  const match = source.match(regex);
  return match ? match[1].trim() : null;
}

function main() {
  const brandSrc = fs.readFileSync(brandPath, "utf8");
  const tailwindSrc = fs.readFileSync(tailwindPath, "utf8");
  const badgeSrc = fs.existsSync(badgeColorsPath)
    ? fs.readFileSync(badgeColorsPath, "utf8")
    : "";
  const globalCss = fs.readFileSync(globalCssPath, "utf8");
  const labelsCss = fs.existsSync(labelsCssPath)
    ? fs.readFileSync(labelsCssPath, "utf8")
    : "";

  const existing = fs.existsSync(outPath)
    ? JSON.parse(fs.readFileSync(outPath, "utf8"))
    : { primitives: { color: {} }, semantic: { light: {}, dark: {} } };

  const primary = extractHexBlock(brandSrc, "ioioBrand");
  const gray = extractHexBlock(tailwindSrc, "gray");
  const error = extractHexBlock(tailwindSrc, "error");
  const warning = extractHexBlock(tailwindSrc, "warning");
  const success = extractHexBlock(tailwindSrc, "success");
  const badge = extractBadgeColors(badgeSrc);

  if (Object.keys(primary).length) existing.primitives.color.primary = primary;
  if (Object.keys(gray).length) existing.primitives.color.gray = gray;
  if (Object.keys(error).length) existing.primitives.color.error = error;
  if (Object.keys(warning).length) existing.primitives.color.warning = warning;
  if (Object.keys(success).length) existing.primitives.color.success = success;
  if (Object.keys(badge).length) existing.primitives.color.badge = badge;

  const ringColor = extractCssVar(globalCss, "--tw-ring-color");
  if (ringColor) {
    existing.primitives.color.ring = { $value: ringColor.toUpperCase(), $type: "color" };
  }

  const labelColor = extractCssVar(labelsCss, "--ioio-label-color");
  if (labelColor && existing.primitives.color.info) {
    existing.primitives.color.info.label = {
      $value: labelColor.toUpperCase(),
      $type: "color",
      $description: "--ioio-label-color",
    };
  }

  existing.$metadata = {
    ...existing.$metadata,
    lastExtractedAt: new Date().toISOString(),
  };

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(existing, null, 2) + "\n", "utf8");
  console.log(`Updated ${path.relative(rootDir, outPath)} (${Object.keys(badge).length / 2} badge tones synced)`);
}

main();
