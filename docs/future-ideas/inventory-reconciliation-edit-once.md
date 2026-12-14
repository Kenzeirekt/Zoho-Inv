# Future implementation: one-time post-reconciliation edit

**Status:** Deferred idea — documented only; not implemented in the current workflow.

## Goal

Allow an Admin or Manager to correct a finalized inventory reconciliation when the original reconciliation contains an accidental or discovered error, while preventing repeated edits to finalized records.

## Proposed interaction

1. In **Inventory**, an authorized Admin or Manager selects **Edit Reconciliation** on a finalized item.
2. Show a small contextual sublist with:
   - **Vendor Details**
   - **Payment Details**
   - **Quantity Details**
3. Selecting one sublist option displays only its corresponding edit panel.
4. The user changes the relevant values and selects **Submit Changes**.
5. Before any write occurs, show a confirmation step that summarizes the selected section and the proposed changes. No database submission occurs until the user explicitly confirms.
6. After a successful confirmed submission, permanently lock this one-time edit action for that reconciliation. The edit action must not be available again.

## Rules and safeguards to decide during implementation

- Enforce the one-time edit limit in the backend/database, not only by hiding the frontend button.
- Record the original values, corrected values, editor, timestamp, and reason in the audit log.
- Quantity corrections must create compensating stock movements; never overwrite the stock balance without a ledger entry.
- Vendor and payment corrections must preserve invoice/payment integrity and recalculate paid/outstanding totals.
- A failed submission must not consume the one-time edit allowance.
- A confirmed successful edit must be atomic and idempotent.
- Decide whether the one-time allowance applies per inventory item, per supplier invoice, or per reconciliation event.
- Decide whether quantity, vendor, and payment sections share one edit allowance or each have an independent allowance. The initial request implies one total edit, but this needs confirmation before implementation.

## Related application areas

- Inventory list and item detail
- Item reconciliation and shared-invoice reconciliation
- Purchase invoice and payment records
- Stock movement ledger
- Audit logs
