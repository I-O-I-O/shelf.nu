# Shelf.nu — IOIO Lab Design System (Light + Dark / Black Mode)

Design file, W3C/Tokens Studio variables, and 1:1 component spec sheets for `I-O-I-O/shelf.nu` across **Light Mode** and **Dark / Black Mode**. Every fill, stroke, text color, padding, gap, corner radius, text style, and shadow is bound to Figma Variables & Styles.

## Quick Links
- **Live Figma File (Full Library):** [Shelf.nu — IOIO Lab Design System](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf)
- **Page `01 — Foundations` (Dark / Black Mode):** [Open Dark Foundations (`16:36`)](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf?node-id=16-36)
- **Page `02 — Core Components`:** [Open Components Page (`1:109`)](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf?node-id=1-109)
- **Page `03 — Page Templates` (Light & Dark Side-by-Side):** [Open Templates Page (`1:110`)](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf?node-id=1-110)
- **Page `04 — Mobile Patterns & Components`:** [Light Kit (`26:4`)](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf?node-id=26-4) · [Dark Kit (`26:281`)](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf?node-id=26-281)
- **Page `05 — Mobile Screens (Current vs. Proposed)`:** [Open Mobile Screens (`26:3`)](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf?node-id=26-3)
- **Mobile Specification & Audit:** [`MOBILE_DESIGN_SYSTEM.md`](./MOBILE_DESIGN_SYSTEM.md)
- **Design Tokens (W3C / Tokens Studio):** [`design-tokens.json`](./design-tokens.json)
- **Code ↔ Figma Inventory:** [`DESIGN_SYSTEM.md`](./DESIGN_SYSTEM.md)
- **Sync Workflow:** [`SYNC_GUIDE.md`](./SYNC_GUIDE.md)

## Previews

### Light Mode (`02 — Core Components`)
| Button Matrix | Input & Select Matrix |
|---|---|
| ![Button Matrix (Light)](./previews/button-matrix.png) | ![Input & Select Matrix (Light)](./previews/input-select-matrix.png) |

### Dark / Black Mode (Foundations, Components & Templates)
| Dark Foundations & Logos | Dark Assets Inventory Template |
|---|---|
| ![Dark Foundations](./previews/dark-foundations.png) | ![Dark Assets Inventory List](./previews/dark-assets-list.png) |

| Dark Button Matrix | Dark Input & Select Matrix |
|---|---|
| ![Dark Button Matrix](./previews/dark-button-matrix.png) | ![Dark Input & Select Matrix](./previews/dark-input-select-matrix.png) |

## What's Inside

### 1. Foundation Tokens (`design-tokens.json`)
- **Primitives:** Brand (`ioioBrand` `#E4032E`), Gray, Slate, Error, Warning, Success, Info, all 10 WCAG AA `BADGE_COLORS` pairs (Light `badge/*` and Dark `badge-dark/*`), true near-black `dark/*` surface/border tokens (`#0A0A0C`, `#121316`, `#1C1E24`, `#262932`, `#353945`), and sidebar tokens.
- **Semantic Color (`Light` & `Dark` Modes):** Full `color/bg/*`, `color/text/*`, `color/border/*`, `color/badge/*`, `color/sidebar/*`, and `color/logo/mark` mappings — switching a frame's Variable Mode between `Light` and `Dark` updates every surface, border, badge, and text node automatically.
- **Spacing, Radius & Typography:** `4px` base spacing scale (including `spacing/0-5` `2px` and `spacing/10-5` `42px`), border radii (`radius/none` through `radius/full`, including `radius/xs` `3px`), 7 shadow elevations, and all 17 `Inter` composite typography styles.

### 2. Rebuilt Spec Sheets (Direct Figma Node Links)

| Component Sheet | Light Mode Node | Dark / Black Mode Node | Coverage |
|---|---|---|---|
| **Button** | [Button (`5:2`)](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf?node-id=5-2) | [Dark Button (`16:215`)](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf?node-id=16-215) | 10 variants × 5 states, `xs`/`sm`/`md` sizes, icon & input-attachment variants, master Component Sets (24 + 18 variants) |
| **Input & Select** | [Input & Select (`6:2`)](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf?node-id=6-2) | [Dark Input & Select (`16:614`)](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf?node-id=16-614) | Input 6 states (42px height), required `*`, icon, add-on, attached button, textarea, Radix Select (incl. open menu) |
| **Badge** | [Badge (`6:255`)](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf?node-id=6-255) | [Dark Badge (`16:904`)](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf?node-id=16-904) | All 10 `BADGE_COLORS` × With Dot / No Dot / No Bg, `GrayBadge`, `ReturnedBadge`, `UnavailableBadge`, master Component Set (20 variants) |
| **Surfaces, Feedback & Navigation** | [Surfaces (`7:2`)](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf?node-id=7-2) | [Dark Surfaces (`16:1182`)](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf?node-id=16-1182) | `InfoBox`, `WarningBox`, `Card`, Radix `Tabs`, `AlertDialog` (Default & Destructive), `SidebarMenuButton` CVA (24 variants) |
| **Brand Logos (`IOIO Logo`)** | [Light + Dark Logos (`16:36`)](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf?node-id=16-36) | [IOIO Logo Set (`16:214`)](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf?node-id=16-214) | Official `ioio-logo-red.png` (Light) & `ioio-logo-white.png` (Dark) |
| **Page Templates** | [Assets List Light (`17:2`)](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf?node-id=17-2) · [Detail Light (`17:198`)](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf?node-id=17-198) | [Assets List Dark (`17:100`)](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf?node-id=17-100) · [Detail Dark (`17:277`)](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf?node-id=17-277) | 100% variable-bound Light vs. Dark / Black Mode comparison screens |
| **Mobile Component Kit (`04`)** | [Mobile Kit Light (`26:4`)](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf?node-id=26-4) | [Mobile Kit Dark (`26:281`)](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf?node-id=26-281) | Header, Student/Staff Bottom Nav, More & Notification Sheets, Filter Chips, 44px Stepper, Equipment Card, Bottom-Sheet AlertDialog, Toast |
| **Mobile Screens (`05`)** | [Student (`27:2`)](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf?node-id=27-2) · [Loans (`27:433`)](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf?node-id=27-433) · [Staff & Settings (`28:2`)](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf?node-id=28-2) | Built side-by-side inside each Band (`390×844` Light + Dark) | 14 mobile screens distinguishing Current Implementation vs. Proposed Improvements across all 9 workflows ([full spec](./MOBILE_DESIGN_SYSTEM.md)) |

## How to Reuse

### For Designers (Figma)
- **Live Figma File:** Open [Shelf.nu — IOIO Lab Design System](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf) directly, duplicate to your drafts, or publish as a team library. Switch any frame's `Color` Variable Mode between `Light` and `Dark`.
- **Offline `.fig` Backup (Placeholder):** To archive or import an offline copy, export from Figma via **File → Save local copy…** as `design-system/shelf-nu-ioio-lab-design-system.fig`. Anyone can then import it via **Figma → File → Import** and select `shelf-nu-ioio-lab-design-system.fig`.

### For Developers (Tokens & Code)
- **Reuse variables directly:** Import or read [`design-tokens.json`](./design-tokens.json) (W3C Design Tokens / Tokens Studio format) containing every primitive color, `Light`/`Dark` semantic alias, spacing, radius, shadow, and composite typography style.
- **Keep tokens in sync:** Run `node scripts/extract-tokens.mjs` after changing `tailwind.config.ts`, `ioio-brand.ts`, `badge-colors.ts`, or CSS variables (see [`SYNC_GUIDE.md`](./SYNC_GUIDE.md)).
