# voting — context

Votes on solutions and stars on documents.
Contract: `docs/API_SPEC.md` §6.4. Rules: `docs/BUSINESS_RULES.md` §5 and §9. Tables: `backend/docs/DATABASE.md` §3.3 and §3.4.

## Rules

- **Lock, read, write, score, in one transaction.** `solutions.lockPublic` holds the solution row, so votes on one solution run one after another and `score` always equals the sum of its votes.
- `score` belongs to `solutions`: change it only through `applyScoreChange`.
- Sending the same vote again, or withdrawing one that does not exist, changes nothing and still answers `200`.
- Voting on one's own solution is allowed.
- Public lists don't know the caller (the auth guard ignores the token there), so the UI reads `GET /resources/:id/my-votes`.

## Ratings

- `RatingService` works like the votes: lock the resource, write, then update `ratingAvg` and `ratingCount` through `PublicResourcesService.applyRating`, in one transaction.
- **The average is computed from the rows**, never from the old average, which is rounded to 2 decimals.
- `DOCUMENT` only (`INVALID_STATE`), and not one's own (`FORBIDDEN`). Unlike votes, where one's own solution is allowed.
- The caller's stars come from `GET /resources/:id/my-rating`, null without a rating.
