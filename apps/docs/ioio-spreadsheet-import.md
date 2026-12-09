# Dormant spreadsheet parser notes

Staff Import currently accepts PDF files only. The CSV/XLSX parser described
here is retained as an internal development reference and is not invoked by
active staff-facing routes. No spreadsheet import functionality is exposed to
staff.

Historically, the staff CSV/XLSX path normalized to `StaffImportRow` and shared
category/location resolution, asset matching, `StaffImportProposal`, review,
the import ledger and canonical Apply services. No schema changes were needed.

CSV uses csv-parse for comma, semicolon and tab detection, BOM handling and quoted fields. XLSX reads stored XML values across sheets, including formula caches; formulas are never evaluated. Macros and external workbook links remain rejected.

Header detection examined the first 40 rows for multiple known concepts and nearby data. Clear inventory tables were included automatically; Notes/Instructions sheets were skipped. The former spreadsheet UI allowed staff to specify a sheet and header row before uploading again. Duplicate/ambiguous column layouts and invalid rows remained visible for review. Metadata, blanks, totals, VAT and freight were excluded.

Spreadsheet rows preserve source sheet/row, raw description, manufacturer, supplier SKU, MPN and quantities. Received/shipped quantities take precedence; ordered-only rows cannot become received stock. Negative/fractional quantities require correction. Duplicate SKU/MPN identities remain separate and require review; quantities are not silently combined.

Semantic enrichment uses the existing strict helper contract in sequential batches of 30 concise rows. Exact source references join results back to parsed rows; helper quantities cannot override parsed quantities. Invalid/missing helper results retain deterministic rows with diagnostics. The helper's credential allowlist is unchanged. All writes still require the existing explicit Apply action.

Product metadata enrichment preserves an existing Shelf model description, a useful source description, or a verified concise helper description. PDF review and Apply retain the product identifiers and document URLs for the independent [Find missing images](./ioio-bulk-product-images.md) action in Staff Inventory.

Limits remain 5 MB and 1,000 product rows. Source-specific provenance lives in existing review details. Parsing logs counts, selected sheet/header and helper batch status without logging row contents.

Import readiness is calculated by `validateImportRowForApply` from the reviewed product identity, quantity, existing/new choice, tracking, and required category/location IDs. Historical `CONFLICT`/`reviewState` values do not gate Apply. The server validates canonical records again and returns `readyCount`, `blockedCount`, and per-row issue codes/messages before claiming inventory writes. Description enrichment never blocks readiness.

New import rows default to quantity tracking, including rows with serial numbers or equipment descriptions. Staff can choose individual tracking explicitly in review; an existing Shelf model keeps its established tracking mode.

Scoped row/selection Apply requires an explicit APPROVE decision for each applied row; unresolved decisions are never automatically approved. Upload and analysis always produce a review proposal, including one-row documents. See [the review boundary](./ioio-import-review-gate.md). Import selected validates only the selected rows and blocks the entire selected batch if any need review, listing all blocked products; staff can fix those rows or select just the ready ones. Remaining draft edits and approvals survive partial imports. Imported rows are excluded from later validation and retries return an explicit already-imported issue. The dashboard panel posts to the same `/staff/import` action; the legacy Home handler also returns structured readiness responses.
