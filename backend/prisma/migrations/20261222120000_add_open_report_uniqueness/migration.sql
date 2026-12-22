-- One open report per user per item. Closed reports do not count, so the user can report
-- the item again. Prisma cannot express a partial index: see DATABASE.md §8.
CREATE UNIQUE INDEX "reports_one_open_per_resource" ON "reports" ("reporter_id", "resource_id") WHERE "status" = 'OPEN';
CREATE UNIQUE INDEX "reports_one_open_per_solution" ON "reports" ("reporter_id", "solution_id") WHERE "status" = 'OPEN';
CREATE UNIQUE INDEX "reports_one_open_per_comment" ON "reports" ("reporter_id", "comment_id") WHERE "status" = 'OPEN';
