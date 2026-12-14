-- Finalized is an inventory intake lifecycle state; invoice status remains 'reconciled'.
ALTER TABLE public.inventory_items
  DROP CONSTRAINT IF EXISTS inventory_items_status_check;

ALTER TABLE public.inventory_items
  ADD CONSTRAINT inventory_items_status_check
  CHECK (status IN ('pending', 'reconciled', 'finalized'));

-- Existing reconciled inventory rows represent completed intake reconciliation.
UPDATE public.inventory_items
SET status = 'finalized'
WHERE status = 'reconciled';
