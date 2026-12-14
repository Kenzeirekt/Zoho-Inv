-- PostgreSQL migration ledger for Stockwise.
-- The initial schema was applied before the ledger existed; record that baseline
-- explicitly so subsequent PostgreSQL migrations can be ordered and verified.
CREATE TABLE IF NOT EXISTS public.app_schema_migrations (
  version integer PRIMARY KEY,
  name text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.app_schema_migrations (version, name)
VALUES (1, '20261212192732_initial_stockwise_schema')
ON CONFLICT (version) DO NOTHING;
REVOKE ALL ON public.app_schema_migrations FROM anon, authenticated;
