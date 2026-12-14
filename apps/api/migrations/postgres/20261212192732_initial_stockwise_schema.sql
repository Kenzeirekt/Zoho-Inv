-- Stockwise initial PostgreSQL schema for Supabase.
-- Applied to project ughsvdwnaxusnrkcgqne; keep this file as the versioned source.
-- API uses a server-side PostgreSQL connection. Do not expose DB credentials to clients.

CREATE TABLE public.users (
  id text PRIMARY KEY,
  username text NOT NULL UNIQUE,
  email text NOT NULL UNIQUE,
  full_name text NOT NULL,
  role text NOT NULL CHECK (role IN ('admin', 'manager', 'category_user')),
  assigned_category text,
  password_hash text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_username_lower_unique ON public.users (lower(username));
CREATE UNIQUE INDEX users_email_lower_unique ON public.users (lower(email));

CREATE TABLE public.sessions (
  token_hash text PRIMARY KEY,
  user_id text NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.categories (
  name text PRIMARY KEY,
  description text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.subcategories (
  id text PRIMARY KEY,
  category_name text NOT NULL REFERENCES public.categories(name) ON DELETE CASCADE,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (category_name, name)
);
CREATE TABLE public.inventory_items (
  id text PRIMARY KEY,
  description text NOT NULL,
  category text NOT NULL REFERENCES public.categories(name) ON UPDATE CASCADE,
  subcategory text NOT NULL,
  quantity double precision NOT NULL CHECK (quantity >= 0),
  unit text NOT NULL,
  location text NOT NULL,
  pack_dimension text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'reconciled')),
  image text,
  notes text,
  entered_at timestamptz NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1
);
CREATE TABLE public.suppliers (
  id text PRIMARY KEY,
  name text NOT NULL,
  contact_person text,
  phone text,
  email text,
  address text,
  tax_id text,
  notes text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX idx_suppliers_name_nocase ON public.suppliers (lower(trim(name)));

CREATE TABLE public.purchase_invoices (
  id text PRIMARY KEY,
  invoice_number text NOT NULL UNIQUE,
  invoice_date date NOT NULL,
  supplier_id text NOT NULL REFERENCES public.suppliers(id) ON DELETE RESTRICT,
  purchase_method text NOT NULL,
  subtotal double precision NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  discount double precision NOT NULL DEFAULT 0 CHECK (discount >= 0),
  tax_amount double precision NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
  other_charges double precision NOT NULL DEFAULT 0 CHECK (other_charges >= 0),
  total_amount double precision NOT NULL CHECK (total_amount >= 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('draft', 'pending', 'partially_paid', 'paid', 'reconciled')),
  notes text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1
);
CREATE TABLE public.purchase_invoice_lines (
  id text PRIMARY KEY,
  invoice_id text NOT NULL REFERENCES public.purchase_invoices(id) ON DELETE CASCADE,
  inventory_item_id text NOT NULL REFERENCES public.inventory_items(id) ON DELETE RESTRICT,
  description text NOT NULL,
  invoiced_quantity double precision NOT NULL CHECK (invoiced_quantity >= 0),
  unit text NOT NULL,
  unit_price double precision NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  discount double precision NOT NULL DEFAULT 0 CHECK (discount >= 0),
  tax_amount double precision NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
  line_total double precision NOT NULL DEFAULT 0 CHECK (line_total >= 0),
  received_quantity double precision CHECK (received_quantity IS NULL OR received_quantity >= 0),
  verification_status text NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('pending', 'verified', 'discrepancy', 'rejected')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.payments (
  id text PRIMARY KEY,
  invoice_id text NOT NULL REFERENCES public.purchase_invoices(id) ON DELETE CASCADE,
  payment_date date NOT NULL,
  payment_method text NOT NULL,
  payment_source text NOT NULL,
  amount double precision NOT NULL CHECK (amount > 0),
  transaction_reference text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.stock_movements (
  id text PRIMARY KEY,
  inventory_item_id text NOT NULL REFERENCES public.inventory_items(id) ON DELETE CASCADE,
  movement_type text NOT NULL CHECK (movement_type IN ('STOCK_IN', 'STOCK_OUT', 'ADJUSTMENT_IN', 'ADJUSTMENT_OUT', 'TRANSFER_IN', 'TRANSFER_OUT', 'RETURN_IN', 'WASTAGE')),
  quantity double precision NOT NULL CHECK (quantity > 0),
  quantity_before double precision NOT NULL CHECK (quantity_before >= 0),
  quantity_after double precision NOT NULL CHECK (quantity_after >= 0),
  source_location text,
  destination_location text,
  reason text NOT NULL,
  reference_type text,
  reference_id text,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (movement_type IN ('STOCK_IN', 'ADJUSTMENT_IN', 'TRANSFER_IN', 'RETURN_IN') AND abs((quantity_after - quantity_before) - quantity) < 0.001)
    OR
    (movement_type IN ('STOCK_OUT', 'ADJUSTMENT_OUT', 'TRANSFER_OUT', 'WASTAGE') AND abs((quantity_before - quantity_after) - quantity) < 0.001)
  )
);
CREATE TABLE public.idempotency_keys (
  id text PRIMARY KEY,
  idempotency_key text NOT NULL,
  method text NOT NULL,
  path text NOT NULL,
  user_id text NOT NULL,
  request_hash text NOT NULL,
  status text NOT NULL CHECK (status IN ('in_progress', 'completed', 'failed')),
  response_status integer,
  response_body text,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  UNIQUE (user_id, method, path, idempotency_key)
);
CREATE TABLE public.operation_journal (
  id text PRIMARY KEY,
  operation_type text NOT NULL,
  entity_type text,
  entity_id text,
  idempotency_key text,
  status text NOT NULL CHECK (status IN ('pending', 'completed', 'failed', 'compensated', 'compensation_failed')),
  payload_json text,
  error_message text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.audit_logs (
  id text PRIMARY KEY,
  user_id text,
  username text,
  user_role text,
  operation_type text NOT NULL,
  entity_type text,
  entity_id text,
  category text,
  previous_value_json text,
  new_value_json text,
  status text NOT NULL CHECK (status IN ('success', 'failure')),
  error_message text,
  ip_address text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_inventory_items_status_cat_created ON public.inventory_items (status, category, created_at DESC);
CREATE INDEX idx_subcategories_category ON public.subcategories (category_name, name);
CREATE INDEX idx_stock_movements_item_created ON public.stock_movements (inventory_item_id, created_at DESC);
CREATE INDEX idx_stock_movements_type ON public.stock_movements (movement_type, created_at DESC);
CREATE INDEX idx_purchase_invoices_supplier_date ON public.purchase_invoices (supplier_id, invoice_date DESC, created_at DESC);
CREATE INDEX idx_purchase_invoices_status ON public.purchase_invoices (status, created_at DESC);
CREATE INDEX idx_purchase_invoice_lines_invoice ON public.purchase_invoice_lines (invoice_id, created_at ASC);
CREATE INDEX idx_purchase_invoice_lines_item ON public.purchase_invoice_lines (inventory_item_id, created_at DESC);
CREATE INDEX idx_payments_invoice ON public.payments (invoice_id, payment_date);
CREATE UNIQUE INDEX idx_payments_invoice_txref ON public.payments (invoice_id, lower(trim(transaction_reference))) WHERE transaction_reference IS NOT NULL AND trim(transaction_reference) <> '';
CREATE INDEX idx_sessions_user ON public.sessions (user_id, expires_at);
CREATE INDEX idx_idempotency_keys_expires ON public.idempotency_keys (expires_at);
CREATE INDEX idx_operation_journal_status ON public.operation_journal (status, created_at DESC);
CREATE INDEX idx_audit_logs_created ON public.audit_logs (created_at DESC);
CREATE INDEX idx_audit_logs_user_op ON public.audit_logs (user_id, operation_type, created_at DESC);
CREATE INDEX idx_audit_logs_entity ON public.audit_logs (entity_type, entity_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.reject_audit_log_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only and cannot be modified';
END;
$$;
CREATE TRIGGER trg_audit_logs_no_update BEFORE UPDATE ON public.audit_logs FOR EACH ROW EXECUTE FUNCTION public.reject_audit_log_mutation();
CREATE TRIGGER trg_audit_logs_no_delete BEFORE DELETE ON public.audit_logs FOR EACH ROW EXECUTE FUNCTION public.reject_audit_log_mutation();

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subcategories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_invoice_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.idempotency_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operation_journal ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.reject_audit_log_mutation() FROM PUBLIC, anon, authenticated;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('stockwise-media', 'stockwise-media', false, 5242880, ARRAY['image/png','image/jpeg','image/webp','image/gif'])
ON CONFLICT (id) DO NOTHING;
