-- Enforce the normalized category -> subcategory -> inventory relationship.
-- Keep the existing public column names (including the historical "catagoryid" spelling)
-- so this migration is compatible with the currently provisioned Supabase schema.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.subcategories WHERE catagoryid IS NULL) THEN
    RAISE EXCEPTION 'Cannot enforce subcategory ownership: subcategories.catagoryid contains NULL values';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.subcategories
    GROUP BY catagoryid, lower(trim(name))
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Cannot enforce case-insensitive subcategory uniqueness: duplicate names exist within a category';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.inventory_items i
    LEFT JOIN public.categories c ON c.catagoryid = i.categoryid
    LEFT JOIN public.subcategories sc
      ON sc.subcategoryid = i.subcategoryid
     AND sc.catagoryid = i.categoryid
    WHERE c.catagoryid IS NULL OR sc.subcategoryid IS NULL
  ) THEN
    RAISE EXCEPTION 'Cannot enforce inventory category/subcategory relationships: orphaned or mismatched inventory rows exist';
  END IF;
END $$;

ALTER TABLE public.subcategories
  ALTER COLUMN catagoryid SET NOT NULL;

-- Category master names are unique, ignoring case and surrounding whitespace.
CREATE UNIQUE INDEX IF NOT EXISTS categories_lower_name_uidx
  ON public.categories (lower(trim(name)));

-- Required as the referenced key for the composite inventory FK.
CREATE UNIQUE INDEX IF NOT EXISTS subcategories_category_subcategory_uidx
  ON public.subcategories (catagoryid, subcategoryid);

-- Names are unique without regard to case/outer whitespace inside one category.
CREATE UNIQUE INDEX IF NOT EXISTS subcategories_category_lower_name_uidx
  ON public.subcategories (catagoryid, lower(trim(name)));

-- Inventory category must exist.
ALTER TABLE public.inventory_items
  ADD CONSTRAINT inventory_items_categoryid_fkey
  FOREIGN KEY (categoryid)
  REFERENCES public.categories (catagoryid)
  ON UPDATE CASCADE
  ON DELETE RESTRICT;

-- The pair must identify a subcategory owned by the same selected category.
ALTER TABLE public.inventory_items
  ADD CONSTRAINT inventory_items_category_subcategory_fkey
  FOREIGN KEY (categoryid, subcategoryid)
  REFERENCES public.subcategories (catagoryid, subcategoryid)
  ON UPDATE CASCADE
  ON DELETE RESTRICT;
