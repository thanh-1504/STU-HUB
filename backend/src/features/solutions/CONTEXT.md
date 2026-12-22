# solutions — context

Community solutions for approved exams and labs. Text (5A) and images (5B); AI solutions come in phase 6.
Contract: `docs/API_SPEC.md` §6.1 (`GET /me/solutions`) and §6.4. Rules: `docs/BUSINESS_RULES.md` §5. Tables: `backend/docs/DATABASE.md` §3.4 and §6.

## Rules

- **A new solution is `PENDING` and gets its review in the same transaction.** Without a review it would never reach the queue.
- **Public means solution and resource are both `APPROVED`.** `PUBLIC_ONLY` in the repository holds both conditions; `lockPublic` repeats them in SQL.
- **Every edit goes back to `PENDING`**, so nobody reads content a moderator has not read. The open review is reused without its old AI score; after a decision a new review opens. Votes are kept.
- **Order inside a transaction: solution first, then review**, in edits and in moderation decisions. The update locks the solution row, so two edits cannot open two reviews and nothing deadlocks.
- **Delete:** `APPROVED` becomes `REMOVED` with `removedById` = the author and no reason; `PENDING` and `REJECTED` are deleted with their votes, comments, reviews and reports. The solution row is locked first, so an approval or edit in progress finishes before the status and the images are read.
- Someone else's solution is `NOT_FOUND` unless it is public (`FORBIDDEN`).
- 10 edits per solution per day in Vietnam (`SolutionEditLimitService`), counted after the ownership and state checks. The count lives in the throttler's storage, so a restart resets it.

## Images

- **Same order as a resource:** copy to `solutions/{id}/`, check the copy, save everything in one transaction, then clear staging and queue the scan. Copies are deleted only when the transaction surely saved nothing. After an unknown commit they stay: the recovery job or the orphan job sorts them out.
- **An edit sends the whole list.** Kept images keep their row and scan result; dropped ones lose their row in the transaction and their R2 object after it. The list is checked again once the solution row is locked, because another edit or the scan may have finished.
- **An infected image cannot be kept**, not even by an edit of the text alone.
- **The scan runs beside edits.** Before the system rejects, it locks the solution and reads the images again: the infected one may just have been replaced.
- **Only `CLEAN` images get a link** (15 minutes), for authors and moderators too. `SolutionImageLinksService` is the only place that signs.
- **Every edit and every scan result changes `updatedAt`**, so a moderator never approves images they could not open yet: they get `INVALID_STATE` and load the detail again.

## Easy to get wrong

- Detect AI by `source`, never by a missing author: deleted accounts have none either.
- `contentMd` is stored as written. The page that shows it must not render raw HTML or `javascript:` links.
- `updatedAt` also changes with a vote. That is harmless: approval compares it only while `PENDING`, when nobody can vote.
- An approved solution that was edited is `PENDING`, so deleting it then is a hard delete, although it was public once.
- Every read signs new links, so an image has a different `url` each time: a screen should not reload it on every refetch.
- Never give two images the same `position`, not even inside the transaction: the unique index checks row by row.
