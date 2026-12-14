-- The migration ledger is backend-administered only. No client policies are defined.
ALTER TABLE public.app_schema_migrations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.app_schema_migrations FROM anon, authenticated;
