# IOIO Lab — Shelf.nu Design System

Single source of truth for mapping the `I-O-I-O/shelf.nu` web application codebase to Figma.

- **Repository:** `https://github.com/I-O-I-O/shelf.nu`
- **Tokens File:** [`design-system/design-tokens.json`](./design-tokens.json)
- **Mobile Spec (Current vs. Proposed):** [`design-system/MOBILE_DESIGN_SYSTEM.md`](./MOBILE_DESIGN_SYSTEM.md)
- **Sync Guide:** [`design-system/SYNC_GUIDE.md`](./SYNC_GUIDE.md)
- **Extractor Script:** [`scripts/extract-tokens.mjs`](../scripts/extract-tokens.mjs)

---

## Naming Conventions

### Figma Variables
- **Primitives** (`Primitives` collection, 1 mode: `Value`):
  - `primary/25` → `primary/900` (IOIO Lab red `#E4032E`)
  - `gray/25` → `gray/900`
  - `error/25` → `error/900`
  - `warning/25` → `warning/900`
  - `success/25` → `success/900`
  - `info/50`, `info/500`, `info/700`, `info/label`
- **Semantic Colors** (`Color` collection, modes: `Light`, `Dark`):
  - `color/bg/*`, `color/text/*`, `color/border/*`, `color/badge/*`, `color/sidebar/*`, `color/logo/mark`
  - **Dark / Black Mode:** True near-black canvas (`#0A0A0C`), elevated surface (`#121316`), muted surface (`#1C1E24`), crisp 1px borders (`#262932` / `#353945`), WCAG AA dark-tinted `badge-dark/*` pairs, and inverted white IOIO logo (`ioio-logo-white.png`).
- **Spacing** (`Spacing` collection, mode: `Value`): `spacing/1` (4px) through `spacing/16` (64px)
- **Radii** (`Radius` collection, mode: `Value`): `radius/none`, `radius/sm`, `radius/default`, `radius/md`, `radius/lg`, `radius/xl`, `radius/2xl`, `radius/full`

### Component Naming
Format: `Component / Variant / State` (Figma component sets use `Property=Value` axes).

---

## Code ↔ Figma Component Inventory

| Figma Component | Code File Path | Variants / Props | States |
|---|---|---|---|
| **Button** | `apps/webapp/app/components/shared/button.tsx` | `Variant`: `primary`, `secondary`, `danger`, `info`, `tertiary`, `link`, `link-gray`; `Size`: `xs`, `sm`, `md`; `width`: `auto`/`full`, `icon`, `tooltip`, `attachToInput` | `default`, `hover`, `focus`, `disabled`, `error` |
| **Input** | `apps/webapp/app/components/forms/input.tsx` | `inputType`: `input`/`textarea`; optional `icon`, `addOn`, `required`, `hasAttachedButton`, `hideLabel` | `default`, `focus`, `disabled`, `error` |
| **Select** | `apps/webapp/app/components/forms/select.tsx` | Radix Select (`SelectTrigger`, `SelectContent`, `SelectItem`, `SelectLabel`, `SelectSeparator`); `hideArrow` | `default`, `focus`, `open`, `disabled` |
| **Badge** | `apps/webapp/app/components/shared/badge.tsx` | `color`, `textColor`, `noBg`, `withDot` (predefined or auto-darkened user colors) | `default` |
| **GrayBadge** | `apps/webapp/app/components/shared/gray-badge.tsx` | Static gray pill (`bg-gray-100 text-gray-700`) | `default` |
| **ReturnedBadge** | `apps/webapp/app/components/shared/returned-badge.tsx` | Check icon + `Returned` label | `default` |
| **UnavailableBadge** | `apps/webapp/app/components/shared/unavailable-badge.tsx` | 22×22 circular SVG + tooltip | `default`, `hover` |
| **Card** | `apps/webapp/app/components/shared/card.tsx` | Rounded bordered white container (`px-4 py-3`, `rounded border bg-white`) | `default` |
| **AlertDialog (Modal)** | `apps/webapp/app/components/shared/modal.tsx` | Radix AlertDialog (`Header`, `Title`, `Description`, `Footer`, `Action`, `Cancel`) | `open`, `mobile bottom-sheet` |
| **InfoBox** | `apps/webapp/app/components/shared/info-box.tsx` | Dismissible blue alert (`border-blue-500 bg-blue-50 text-blue-500`) | `visible`, `dismissed` |
| **WarningBox** | `apps/webapp/app/components/shared/warning-box.tsx` | Dismissible warning alert (`border-warning-300 bg-warning-25 text-warning-700`) | `visible`, `dismissed` |
| **Table** | `apps/webapp/app/components/table.tsx` | `Table`, `Th`, `Tr`, `Td` with overflow gradient & hover row (`hover:bg-gray-50`) | `default`, `hover`, `overflowing` |
| **Tabs** | `apps/webapp/app/components/shared/tabs.tsx` | Radix Tabs (`TabsList`, `TabsTrigger`, `TabsContent`) | `active`, `inactive`, `disabled` |
| **Sidebar** | `apps/webapp/app/components/layout/sidebar/` & `apps/webapp/app/styles/layout/sidebar.css` | CSS vars `--sidebar-*`, active item highlight `primary-500`, collapsible on `md:` | `expanded`, `collapsed`, `active`, `hover` |

---

## Typography Hierarchy (`Inter`)
Source: `apps/webapp/tailwind.config.ts`, `apps/webapp/app/styles/fonts.css`, `apps/webapp/app/styles/global.css`.

- `display-2xl`: 72px / 90px / tracking -2%
- `display-xl`: 60px / 72px / tracking -2%
- `display-lg`: 48px / 60px / tracking -2%
- `display-md`: 36px / 44px / tracking -2%
- `display-sm` (`h1`): 30px / 38px / SemiBold
- `display-xs` (`h2`): 24px / 32px / SemiBold
- `text-xl` (`h3`): 18px / 28px / SemiBold
- `text-lg` (`h4`): 18px / 28px / SemiBold
- `text-md`: 16px / 24px
- `text-sm` (`body` default): 14px / 20px
- `text-xs`: 12px / 18px

Physical asset identifiers use `.ioio-identifier` (`font-variant-numeric: slashed-zero tabular-nums`).

---

## Elevation & Shadows
- `DEFAULT`: `0px 1px 2px rgba(16, 24, 40, 0.05)`
- `sm`: `0px 1px 3px rgba(16, 24, 40, 0.1), 0px 1px 2px rgba(16, 24, 40, 0.06)`
- `md`: `0px 4px 8px -2px rgba(16, 24, 40, 0.1), 0px 2px 4px -2px rgba(16, 24, 40, 0.06)`
- `lg`: `0px 12px 16px -4px rgba(16, 24, 40, 0.08), 0px 4px 6px -2px rgba(16, 24, 40, 0.03)`
- `xl`: `0px 20px 24px -4px rgba(16, 24, 40, 0.08), 0px 8px 8px -4px rgba(16, 24, 40, 0.03)`
- `2xl`: `0px 24px 48px -12px rgba(16, 24, 40, 0.18)`
- `3xl`: `0px 32px 64px -12px rgba(16, 24, 40, 0.14)`
