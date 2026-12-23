# Shelf.nu — IOIO Lab Design System (`02 — Core Components`)

Design file, W3C/Tokens Studio variables, and spec sheets for **02 — Core Components**, rebuilt 1:1 to match `I-O-I-O/shelf.nu`. Every fill, stroke, text color, padding, gap, corner radius, text style, and shadow is bound to Figma Variables & Styles.

## Quick Links
- **Live Figma File (Full Library):** [Shelf.nu — IOIO Lab Design System](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf)
- **Page `02 — Core Components`:** [Open Components Page in Figma](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf?node-id=1-109)
- **Design Tokens (W3C / Tokens Studio):** [`design-tokens.json`](./design-tokens.json)
- **Code ↔ Figma Inventory:** [`DESIGN_SYSTEM.md`](./DESIGN_SYSTEM.md)
- **Sync Workflow:** [`SYNC_GUIDE.md`](./SYNC_GUIDE.md)

## Previews
| Button Matrix | Input & Select Matrix |
|---|---|
| ![Button Matrix](./previews/button-matrix.png) | ![Input & Select Matrix](./previews/input-select-matrix.png) |

## What's Inside

### 1. Foundation Tokens (`design-tokens.json`)
- **Primitives (+26):** All 10 WCAG AA `BADGE_COLORS` pairs (`gray`, `orange`, `red`, `amber`, `green`, `indigo`, `blue`, `violet`, `pink`, `brown`), `info/300`, `slate/100`, `slate/900-tw`, and sidebar HSL tokens.
- **Semantic Color (+41):** Hover/disabled states (`brand-hover`, `brand-disabled`, `danger-hover`, `danger-disabled`, `info-hover`, `info-disabled`), focus rings, tabs, sidebar accent/border, and `color/badge/*` across `Light` and `Dark` modes.
- **Spacing, Radius & Typography:** `spacing/0-5` (`2px`), `spacing/10-5` (`42px`), `radius/xs` (`3px`), and all 17 `Inter` composite typography styles including `Text / XS SemiBold`, `Text / SM Bold`, and `Text / MD SemiBold`.

### 2. Rebuilt Spec Sheets (Direct Figma Node Links)
1. **[Button (`5:2`)](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf?node-id=5-2)** (`1550 × 1834`) — All 10 variants × 5 states, size scale (`xs` 30px / `sm` 38px / `md` 42px), icon & input-attachment compositions, and master Component Sets (`Button` 24 variants, `Button / Textual` 18 variants).
2. **[Input & Select (`6:2`)](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf?node-id=6-2)** (`1542 × 1378`) — Input (6 states, exact 42px height), field compositions (required `*`, leading icon, prefix, attached button, textarea), Radix Select (6 states incl. open menu), and master Component Sets.
3. **[Badge (`6:255`)](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf?node-id=6-255)** (`1205 × 939`) — All 10 `BADGE_COLORS` × With Dot / No Dot / No Bg, plus `GrayBadge`, `ReturnedBadge`, `UnavailableBadge`, and master `Badge` Component Set (20 variants).
4. **[Surfaces, Feedback & Navigation (`7:2`)](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf?node-id=7-2)** (`1278 × 1584`) — `InfoBox` & `WarningBox`, `Card`, Radix `Tabs`, `AlertDialog` (Default & Destructive, 448px `max-w-md`), and `SidebarMenuButton` CVA Component Set (24 variants).

## How to Reuse

### For Designers (Figma)
- **Live Figma File:** Open [Shelf.nu — IOIO Lab Design System](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf) directly, duplicate to your drafts, or publish as a team library.
- **Offline `.fig` Backup (Placeholder):** To archive or import an offline copy, export from Figma via **File → Save local copy…** as `design-system/shelf-nu-ioio-lab-design-system.fig`. Anyone can then import it via **Figma → File → Import** and select `shelf-nu-ioio-lab-design-system.fig`.

### For Developers (Tokens & Code)
- **Reuse variables directly:** Import or read [`design-tokens.json`](./design-tokens.json) (W3C Design Tokens / Tokens Studio format) containing every primitive color, `Light`/`Dark` semantic alias, spacing, radius, shadow, and composite typography style.
- **Keep tokens in sync:** Run `node scripts/extract-tokens.mjs` after changing `tailwind.config.ts`, `ioio-brand.ts`, `badge-colors.ts`, or CSS variables (see [`SYNC_GUIDE.md`](./SYNC_GUIDE.md)).
