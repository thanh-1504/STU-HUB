# reports — context

Users report a resource, solution or comment; moderators decide. The only writer of `Report`.
Contract: `docs/API_SPEC.md` §6.7 and §6.8. Rules: `docs/BUSINESS_RULES.md` §11. Table: `backend/docs/DATABASE.md` §3.6.

## Rules

- **A report changes nothing by itself.** The item stays visible until a moderator decides.
- **One open report per user per item**, kept by three partial unique indexes (`WHERE status = 'OPEN'`): the insert fails with `P2002` → `ALREADY_REPORTED`. No check before the insert.
- **The reporter is never returned**, not even to moderators: they may be the author of the reported item. The id stays in the row and out of the log.
- **`DISMISS` closes one report**; others on the item may hold something nobody has read. **`REMOVE_TARGET` closes all open ones** on the item.
- **Nobody dismisses a report on their own content**, admins included. Removing one's own is allowed. Reporting one's own too: uploaders cannot withdraw an approved resource.
- **An item that is already down** (`REMOVED`, `REJECTED`, deleted comment) keeps its open reports; `REMOVE_TARGET` then only closes them, and the reason sent is not stored. A `PENDING` item answers `INVALID_STATE`: its review comes first.
- The removal and the closing are one transaction, **item first, then reports in id order**. Creating a report locks the item too.
- `reason` is required for a resource or solution (its author reads it) and refused for a comment, which cannot store one.

## Easy to get wrong

- The removal goes through `ResourcesService`, `SolutionsService` and `CommentsService`, not through `moderation`: `markRemoved` there takes the transaction.
- A hard-deleted solution takes its reports, its comments and the reports on those with it (developer's decision, 2026-12-22).
- An author can edit a reported solution: moderators read the current text, not the reported one.
- `FIX_ANSWER_KEY` comes in phase 6. It should close the `WRONG_CONTENT` reports of the exam only.
