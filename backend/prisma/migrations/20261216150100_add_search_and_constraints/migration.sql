-- Objects Prisma cannot express. Listed in backend/docs/DATABASE.md §8.

-- Vietnamese search: "toan cao cap" matches "Toán cao cấp".
-- unaccent() is STABLE but a generated column needs IMMUTABLE functions, hence the wrapper.
CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA public;

CREATE FUNCTION immutable_unaccent(text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
AS $$ SELECT public.unaccent('public.unaccent'::regdictionary, $1) $$;

-- A plain column cannot become a generated one, so replace it. Dropping it drops its index.
ALTER TABLE "resources" DROP COLUMN "search_vector";
ALTER TABLE "resources" ADD COLUMN "search_vector" tsvector
  GENERATED ALWAYS AS (
    to_tsvector('simple', immutable_unaccent("title" || ' ' || coalesce("description", '')))
  ) STORED;
CREATE INDEX "resources_search_vector_idx" ON "resources" USING GIN ("search_vector");

-- One AI solution per resource
CREATE UNIQUE INDEX "solutions_one_ai_per_resource" ON "solutions" ("resource_id") WHERE "source" = 'AI';

-- Exactly one target
ALTER TABLE "moderation_reviews" ADD CONSTRAINT "moderation_reviews_one_target_check"
  CHECK (num_nonnulls("resource_id", "solution_id") = 1);
ALTER TABLE "reports" ADD CONSTRAINT "reports_one_target_check"
  CHECK (num_nonnulls("resource_id", "solution_id", "comment_id") = 1);

-- Value ranges
ALTER TABLE "document_ratings" ADD CONSTRAINT "document_ratings_stars_check"
  CHECK ("stars" BETWEEN 1 AND 5);
ALTER TABLE "solution_votes" ADD CONSTRAINT "solution_votes_value_check"
  CHECK ("value" IN (-1, 1));
ALTER TABLE "quizzes" ADD CONSTRAINT "quizzes_page_range_check"
  CHECK ("page_from" >= 1 AND "page_to" >= "page_from");
ALTER TABLE "quiz_questions" ADD CONSTRAINT "quiz_questions_options_check"
  CHECK (cardinality("options") = 4 AND "correct_index" BETWEEN 0 AND 3);
ALTER TABLE "mock_exam_attempts" ADD CONSTRAINT "mock_exam_attempts_score_check"
  CHECK ("score" BETWEEN 0 AND 1000);
-- IS NOT NULL is needed: a CHECK that evaluates to NULL passes
ALTER TABLE "exam_questions" ADD CONSTRAINT "exam_questions_mcq_check"
  CHECK (
    "type" <> 'MCQ'
    OR ("correct_index" IS NOT NULL AND "correct_index" >= 0 AND "correct_index" < cardinality("options"))
  );
