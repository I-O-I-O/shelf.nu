# Shelf.nu — IOIO Lab Design System (`02 — Core Components`)

Look here's the design file and spec sheets for **02 — Core Components**, rebuilt 1:1 to match `I-O-I-O/shelf.nu`. Every fill, stroke, text color, padding, gap, corner radius, text style, and shadow is bound to Figma Variables & Styles.

- **Live Figma File:** [Shelf.nu — IOIO Lab Design System](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf?node-id=1-109)

## Previews
| Button Matrix | Input & Select Matrix |
|---|---|
| ![Button Matrix](./previews/button-matrix.png) | ![Input & Select Matrix](./previews/input-select-matrix.png) |

## What's Inside

### 1. New Foundation Tokens
- **Primitives (+26):** All 10 WCAG AA `BADGE_COLORS` pairs (`gray`, `orange`, `red`, `amber`, `green`, `indigo`, `blue`, `violet`, `pink`, `brown`), `info/300`, `slate/100`, `slate/900-tw`, and sidebar HSL tokens.
- **Semantic Color (+41):** Hover/disabled states (`brand-hover`, `brand-disabled`, `danger-hover`, `danger-disabled`, `info-hover`, `info-disabled`), focus rings, tabs, sidebar accent/border, and `color/badge/*`.
- **Spacing, Radius & Type (+3 each):** `spacing/0-5` (2px), `spacing/10-5` (42px), `radius/xs` (3px), plus `Text / XS SemiBold`, `Text / SM Bold`, and `Text / MD SemiBold` (Inter).

### 2. Rebuilt Spec Sheets
1. **Button** (`1550 × 1834` · node `5:2`) — All 10 variants × 5 states, size scale (`xs` 30px / `sm` 38px / `md` 42px), icon & input-attachment compositions, and master Component Sets (`Button` 24 variants, `Button / Textual` 18 variants).
2. **Input & Select** (`1542 × 1378` · node `6:2`) — Input (6 states, exact 42px height), field compositions (required `*`, leading icon, prefix, attached button, textarea), Radix Select (6 states incl. open menu), and master Component Sets.
3. **Badge** (`1205 × 939` · node `6:255`) — All 10 `BADGE_COLORS` × With Dot / No Dot / No Bg, plus `GrayBadge`, `ReturnedBadge`, `UnavailableBadge`, and master `Badge` Component Set (20 variants).
4. **Surfaces, Feedback & Navigation** (`1278 × 1584` · node `7:2`) — `InfoBox` & `WarningBox`, `Card`, Radix `Tabs`, `AlertDialog` (Default & Destructive, 448px `max-w-md`), and `SidebarMenuButton` CVA Component Set (24 variants).

## How to Use
- **Open the `.fig` file:** In Figma, go to **File → Import** and select `shelf-nu-ioio-lab-design-system.fig` (or open the live Figma link above and export a local backup via **File → Save local copy…**).
- **Inspect & sync tokens:** Check [`design-tokens.json`](./design-tokens.json) and [`SYNC_GUIDE.md`](./SYNC_GUIDE.md) to sync Figma variables with Tailwind/CSS, or run `node scripts/extract-tokens.mjs`.
