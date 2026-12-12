-- Enforce case-insensitive subcategory uniqueness within each category.
-- The adapter uses ON CONFLICT DO NOTHING and then reads the canonical spelling.
CREATE UNIQUE INDEX IF NOT EXISTS idx_subcategories_category_lower_name
  ON public.subcategories (category_name, lower(name));
