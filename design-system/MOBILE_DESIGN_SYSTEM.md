# IOIO Lab — Shelf.nu Mobile Design System (Light + Dark / Black Mode)

Extension of the unified `I-O-I-O/shelf.nu` design system covering the mobile web experience (`< 768px` / `md:` breakpoint). Reuses 100% of existing desktop Figma Variable Collections (`Primitives`, `Color` Light & Dark, `Spacing`, `Radius`) and `Inter` Text / Effect Styles.

- **Live Figma File:** [Shelf.nu — IOIO Lab Design System](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf)
- **Page `04 — Mobile Patterns & Components`:** [Light Kit (`26:4`)](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf?node-id=26-4) · [Dark / Black Kit (`26:281`)](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf?node-id=26-281)
- **Page `05 — Mobile Screens (Current vs. Proposed)`:** [Band 1 Student (`27:2`)](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf?node-id=27-2) · [Band 2 Loans (`27:433`)](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf?node-id=27-433) · [Band 3 Staff & Settings (`28:2`)](https://www.figma.com/design/gAb8z3prmicBDIFkndFenf?node-id=28-2)

---

## Mobile Previews

### Mobile Component Kit (`04 — Mobile Patterns & Components`)
| Light Mode | Dark / Black Mode |
|---|---|
| ![Mobile Components Light](./previews/mobile/mobile-components-light.png) | ![Mobile Components Dark](./previews/mobile/mobile-components-dark.png) |

### Mobile Screens (`05 — Mobile Screens: Current vs. Proposed`)
- **Band 1 — Student Dashboard, Inventory Browsing & Equipment Detail:**
  ![Student Mobile Screens](./previews/mobile/mobile-screens-student.png)
- **Band 2 — Borrowing Checkout, Return & Condition Check, My Loans:**
  ![Loans & Borrowing Mobile Screens](./previews/mobile/mobile-screens-loans.png)
- **Band 3 — Staff Dashboard & Approvals, Handbook & Account Settings:**
  ![Staff & Settings Mobile Screens](./previews/mobile/mobile-screens-staff-settings.png)

---

## Responsive & Ergonomic Specifications

| Rule | Specification | Code Source |
|---|---|---|
| **Mobile Breakpoint** | `< 768px` (`md:hidden` / `@media (max-width: 767px)`) | `apps/webapp/app/styles/global.css`, `mobile-navigation.tsx` |
| **Reference Viewport** | `390 × 844 px` (standard modern phone, 16px horizontal page gutter) | `IoioPageContainer` |
| **Minimum Touch Target** | `44 × 44 px` (`min-w-11 min-h-11` / `size-11`) for all buttons, nav rows & sheet close buttons | `global.css`, `button.tsx`, `mobile-navigation.tsx` |
| **iOS Input Anti-Zoom** | `16px` (`Text / MD`) minimum font size on all `<input>`, `<select>`, and `<textarea>` | `global.css` (`@media (max-width: 767px)`) |
| **Safe-Area Insets** | Top header `pt-[env(safe-area-inset-top)]`; bottom nav & sheets `pb-[env(safe-area-inset-bottom)]`; content `pb-[calc(5rem+env(safe-area-inset-bottom))]` | `mobile-navigation.tsx`, `student-shell.tsx`, `staff-shell.tsx` |
| **Dialogs & Drawers** | Full-width bottom sheets (`rounded-t-2xl`, `max-h-[80dvh–85dvh]`, `touch-pan-y overscroll-contain`) | `modal.tsx`, `notification-panel.tsx`, `operations-mobile-selector.tsx` |
| **Toast Offset (Proposed)** | Anchor `80px` above bottom edge (`bottom-[calc(4.5rem+env(safe-area-inset-bottom))]`) so toasts never cover bottom tabs | `toast.tsx` (proposed improvement) |

---

## Current Implementation vs. Proposed Mobile Improvements

| Area | Current Implementation (`apps/webapp`) | Proposed Mobile Improvement (Figma) |
|---|---|---|
| **Mobile Header** | `MobileIoioHeader` (`56px`, sticky blurred) places `AccountName` text next to Notification Bell & Basket (`Basket` text on staff), crowding `390px` viewports. | Remove truncated `AccountName` and `"Basket"` text from header (move user identity into `More` sheet & Settings); add subtle `1px` bottom border and clean `44×44` icon + count buttons. |
| **Mobile Bottom Nav** | `MobileBottomNavigation`: Student 5-tab (`Home`, `My Loans`, `Checkout`, `Report`, `More`) & Staff 4-tab (`Home`, `Assets`, `Checkout`, `More`). Active tab relies only on text color (`text-primary-800`) with `0.68rem` labels. | Add tinted active icon pill (`color/bg/brand-subtle`, `radius/full`), lift label to `12px` (`Text / XS SemiBold`), surface live item count badge on `Checkout`, and add a `36×4px` drag handle to the `More` sheet. |
| **Student Dashboard** | `/ioio` opens directly into `SectionHeading` + search input + `Filters` sheet trigger + `InventoryViewToggle` + `AnnualAccessBanner`. | Add a compact top status strip (`2 Active Loans · Annual access approved` + `Scan QR` button) above horizontally scrollable Lab Area filter chips (`All`, `Cameras`, `Audio`, `Lab Kits`) for single-thumb filtering. |
| **Inventory Browsing & Filters** | Filter controls live inside a modal `Sheet` (`InventoryFilterControls`); staff tables collapse via `.ioio-responsive-card-table`. | Combine sticky `16px` search bar with horizontal filter chip rail + active filter count pill, and unified mobile equipment cards (`64–76px` thumbnail, `ioio-identifier`, WCAG AA status pill, direct `+ Borrow` CTA). |
| **Equipment Details** | Long vertical scroll placing availability and borrow controls below hero image and metadata. | Compact 16:10 hero image with floating availability badge, scannable `2×2` spec grid (`Asset ID`, `Location`, `Category`, `Loan Limit`), and a **sticky bottom action bar** (`QuantityStepper` + full-width `Add to Borrow List` CTA). |
| **Borrowing Workflow** | Multi-intent checkout list (`ioio.checkout.tsx`) with inline QR scan & quantity stepper. | Clear 3-step progress bar (`1. Items → 2. QR Verify → 3. Confirm`), highlighted QR self-checkout card, tactile `44px` steppers, and full-width `Confirm Borrow` button. |
| **Returning Workflow** | Form-based condition toggle (`ok`/`problem`) and `IOIO_RETURN_REPORT_TYPES` (`ioio.return.tsx`). | Side-by-side visual condition cards (`Everything OK` vs `Report Problem`), selectable issue-type pill chips (`Broken or damaged`, `Missing parts`, `Not working`, `Other`), and clear return-zone reminder. |
| **My Loans** | Vertical stack of loan sections (`ioio.loans.tsx`) with popover info & action forms. | Segmented filter tabs (`Active`, `Pickup`, `Past`), due-date countdown pills (`Overdue 1d`, `Due in 2d`, `Ready for Pickup`), and side-by-side `40–44px` `Extend` / `Return` buttons. |
| **Staff Approvals & Inventory** | `OperationsMobileSelector` sheet + `.ioio-responsive-card-table` / `.import-review-table` stacked `data-label` table rows. | Top `2×2` KPI summary grid (`Approvals`, `Overdue`, `Prep Queue`, `Return Checks`) + dedicated mobile approval cards with equal-width `42–44px` `Decline` / `Approve` buttons. |
| **Dialogs & Notifications** | `NotificationPanel` uses a `side="bottom"` `Sheet` (`max-h-[85dvh]`), but currently lacks `dark:` classes. `Toast` sits at `bottom-0`. | Standardize drag handle (`36×4px`) across `More`, `Notifications`, and `AlertDialog` sheets; bind `NotificationPanel` to semantic `Color` variables so Dark Mode works automatically; lift `Toast` above bottom nav. |
| **Handbook & Account Settings** | Category-grouped article lists (`handbook._index.tsx`) and stacked settings routes (`ioio.settings.*`). | Unified search bar, compact category rows with guide-count/safety badges, and iOS/Android-style grouped Account Settings rows (`Annual Borrowing Access` status pill, `Appearance: Light / Dark`, `Email Notifications`, `Log out`). |

---

## Mobile Code ↔ Figma Component Mapping

| Figma Component (`04 — Mobile Patterns`) | Code File Path | Notes |
|---|---|---|
| `Mobile / Header (Proposed)` | `apps/webapp/app/components/ioio-shared/mobile-navigation.tsx` | `MobileIoioHeader` |
| `Student Bottom Nav — Proposed` | `apps/webapp/app/components/ioio-shared/mobile-navigation.tsx` & `ioio-student/student-shell.tsx` | 5 tabs (`Home`, `My Loans`, `Checkout`, `Report`, `More`) |
| `Staff Bottom Nav — Proposed` | `apps/webapp/app/components/ioio-shared/mobile-navigation.tsx` & `ioio-staff/staff-shell.tsx` | 4 tabs (`Home`, `Assets`, `Checkout`, `More`) |
| `Mobile / More Sheet` | `apps/webapp/app/components/ioio-shared/mobile-navigation.tsx` | Radix `Sheet` (`side="bottom"`, `rounded-t-2xl`) |
| `Mobile / Notifications Sheet` | `apps/webapp/app/components/ioio-shared/notification-panel.tsx` | Adds Dark Mode parity via semantic tokens |
| `Mobile / QuantityStepper (44px)` | `apps/webapp/app/components/ioio/quantity-stepper.tsx` | Enforces `44×44` touch targets |
| `Mobile / Equipment Card (Proposed)` | `apps/webapp/app/components/ioio-student/student-ui.tsx` | Compact thumb + status badge + `+ Borrow` |
| `Mobile / Bottom-Sheet AlertDialog` | `apps/webapp/app/components/shared/modal.tsx` | `rounded-t-2xl` mobile dialog with stacked 44px actions |
| `OperationsMobileSelector` | `apps/webapp/app/components/ioio-staff/operations-mobile-selector.tsx` | Staff queue picker sheet |
