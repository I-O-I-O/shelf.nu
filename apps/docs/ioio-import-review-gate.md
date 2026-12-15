# Inventory import review boundary

Inventory document analysis creates a review proposal. It must not create or
update assets, models, categories, locations or quantities. The proposal stays
pending until authorized staff review the evidence and quantities, explicitly
approve rows, and apply the import.

## Required safeguards

- Enforce staff permissions and organization scope on every request.
- Preserve source evidence and reject values that cannot be verified against it.
- Derive quantities deterministically from the document and keep duplicate
  protection active across retries and repeat submissions.
- Keep analysis, proposal editing and inventory application as separate phases.
- Require submitted approvals for every row included in an Apply operation.
- Make failures visible and recoverable without reporting inventory writes that
  did not complete.

A successful analysis or saved proposal is not evidence that inventory changed.
Only a completed Apply operation may write canonical inventory records.
