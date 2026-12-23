# Design System Sync Guide (Code ↔ Figma)

This guide keeps `I-O-I-O/shelf.nu` and its Figma Design System in sync without rebuilding manually.

---

## 1. Code → `design-tokens.json`

Whenever brand colors (`apps/webapp/app/config/ioio-brand.ts`), Tailwind theme values (`apps/webapp/tailwind.config.ts`), or CSS custom properties (`apps/webapp/app/styles/global.css`, `ioio-labels.css`) change, run:

```bash
node scripts/extract-tokens.mjs
```

This updates `design-system/design-tokens.json` in place while preserving semantic aliases, typography notes, and descriptions. Commit the updated JSON alongside your code PR.

---

## 2. `design-tokens.json` → Figma

### Option A: Tokens Studio for Figma (recommended for ongoing sync)
1. Install the **Tokens Studio for Figma** plugin.
2. Point it to **GitHub Sync** (or import `design-system/design-tokens.json` manually via *Load JSON*).
3. Map token sets:
   - `primitives` → **Primitives** collection (`Value` mode)
   - `semantic/light` → **Color** collection (`Light` mode)
   - `semantic/dark` → **Color** collection (`Dark` mode)
4. Click **Sync to Variables / Styles** to update existing Figma variables without detaching component instances.

### Option B: Figma MCP (AI-assisted updates)
Ask your agent to read `design-system/design-tokens.json` and update only the changed variables in the Figma file via `use_figma`.

---

## 3. Figma → Code (Designer-Driven Updates)

1. In Figma, update the variable value in **Primitives** or **Color** (Light/Dark).
2. Export variables via **Tokens Studio → Export / Push PR** (or Figma's Variables REST API / Export JSON plugin) back into `design-system/design-tokens.json`.
3. Open a pull request updating:
   - `apps/webapp/app/config/ioio-brand.ts` (for `primary/*` changes)
   - `apps/webapp/tailwind.config.ts` (for palette, fontSize, boxShadow, or borderRadius changes)
   - `apps/webapp/app/styles/global.css` (for `--sidebar-*` or `--tw-ring-color` changes)
4. Run `node scripts/extract-tokens.mjs` in CI or locally to confirm `design-tokens.json` matches the codebase cleanly.
