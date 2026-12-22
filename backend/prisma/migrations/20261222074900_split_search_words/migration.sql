-- Search words joined by - _ . or / count as separate words. PostgreSQL's parser reads
-- "2023-2024" as 2023 and -2024, and "HK1/2023" as one file path, so they were not found.
-- One function for the stored text and for the search text: both must be split the same way.
CREATE FUNCTION immutable_search_text(text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
AS $$ SELECT translate(public.immutable_unaccent($1), '-_./', '    ') $$;

-- PostgreSQL 17 can change the expression in place: every row is computed again from its
-- title and description, and the index stays.
ALTER TABLE "resources" ALTER COLUMN "search_vector" SET EXPRESSION AS (
  to_tsvector('simple', immutable_search_text("title" || ' ' || coalesce("description", '')))
);
