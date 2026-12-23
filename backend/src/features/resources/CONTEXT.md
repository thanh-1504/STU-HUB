# resources — context

Uploaded exams, documents and labs, and their files.
Contract: `docs/API_SPEC.md` §6.1 (`GET /me/uploads`), §6.3 and §7. Rules: `docs/BUSINESS_RULES.md` §3. Tables: `backend/docs/DATABASE.md` §3.3.
Phase 4B covers submitting, "my uploads", editing and withdrawing; 4C the virus scan, file links and the state changes that `moderation` calls. 4D the public lists, search and detail (`PublicResourcesService`).

## Rules

- **Every new resource is `PENDING`**, trusted users included, and gets a pending review (`SubmissionService.createPendingForResource`) **in the same transaction** as the resource and its files. A resource without a review would never reach the moderation queue.
- **Order of `create`:** check subject, lecturer and exam term (no R2 work yet) → `upload.acceptFiles` → duplicate check → transaction → delete staging. R2 work stays outside the transaction. The response is read inside it, so nothing after the commit can turn a success into an error.
- **Delete the copies only when the resource is certainly not saved** (R2 cannot restore them):
  - failure before the commit: rolled back, the copies are deleted, staging stays;
  - failed commit, resource found: it was saved and only the answer got lost, so it counts as a success;
  - failed commit, resource not found or the look-up fails: unknown (the commit may still be running). Copies and staging stay, `commit result unknown` is logged, and `clean-orphan-files` removes real orphans.
- **Duplicates** use `dedupeKey` (= `sha256` while the file blocks re-uploads):
  - same file twice in one submission, or a file of a `PENDING` or `APPROVED` resource → `DUPLICATE_FILE`, with `details.resourceId` only when that resource is `APPROVED`;
  - a file of a `REMOVED` resource, or an `INFECTED` file → `FILE_BLOCKED`;
  - a rejected resource frees the hash of its clean files (`markRejected` sets `dedupeKey = null`), so the file can come back;
  - two submissions at the same moment: the unique `dedupe_key` stops the second (`P2002` → `DUPLICATE_FILE`).
- **The resource id is made before the row** (`uuidV7`), because it names the R2 folder `resources/{id}/`. File ids are made in upload order so the files keep that order.
- **Someone else's resource** is `NOT_FOUND` unless it is `APPROVED` (`FORBIDDEN`), so pending items stay invisible.
- **Edit** only while `PENDING`; the update is conditional on it, because a moderator may decide during the request. A kept lecturer is checked against a new subject. When neither subject nor lecturer changes, the pair is not checked again, so an old mismatch cannot block an edit of the title.
- **Withdraw** is a hard delete while `PENDING` or `REJECTED` and no file is `INFECTED`, as one conditional delete. The R2 objects are deleted after the commit; a failure is only logged.
- Responses never contain `r2Key`, `sha256` or `dedupeKey`. `sizeBytes` is converted from `BigInt`.

## Virus scan and jobs

- `create` queues `process-resource` **after** the commit. A failure to queue is only logged: `recover-resource-scans` (every 10 minutes) finds files `PENDING` for over 15 minutes, in any resource status, and `INFECTED` files whose resource was never rejected. It takes the 100 oldest and logs an error when it is full, because scans that always fail would then keep newer ones waiting.
- `ResourceScanService` holds the work, the `*.job.ts` files only register it. Results are written only while the file is `PENDING`, so running twice is safe. Each result also changes the resource's `updatedAt` (same transaction, resource locked first), so a moderator cannot approve a file they could not open yet.
- An infected file: `INFECTED` first, then its `dedupeKey` is restored if a moderator's rejection had cleared it, then the resource is rejected if it is still `PENDING`. A crash in between is repaired by the next run, which also restores a missing `dedupeKey` of an `INFECTED` file.
- Without `CLAMAV_HOST` (development only) the job logs a warning and files stay `PENDING`.
- **`clean-orphan-files` compares the bucket with this database.** Never point two environments at one bucket: each would delete the other's files. As a safety stop it deletes nothing when more than 20 objects, and more than half of the old ones, have no row; that catches an empty or wrong database, not every shared bucket. Objects younger than 7 days stay, which leaves time after a database restore (`backend/README.md`).

## Public reads

- `PublicResourcesRepository` serves the list, detail and related. Guests also read through `ResourcesService.fileLink` (`preview`) and the counts and filter lists in `CatalogRepository`: keep the `APPROVED` rule there too. Every query of the public repository has `status = 'APPROVED'` built in; there is no status parameter.
- The same answer for everyone: the auth guard ignores the token on public routes, so an uploader's own pending resource is `NOT_FOUND` here (they use `/me/uploads`, moderators `/mod/resources/:id`).
- The list is SQL by hand, because Prisma cannot query a `tsvector`. All filters sit in that one query, otherwise `meta.total` would be wrong. Values go in as parameters of `Prisma.sql` only.
- **Search:** every word must appear, whole, in the title, description, subject name or code, or year. `immutable_search_text` (database function) drops accents and splits at `-`, `_`, `.` and `/`; use it on both sides, or "HK1/2023" is not found by "hk1". Known limit: "C#" also finds C and C++. The subjects' words are computed once per subject behind `OFFSET 0`; without it they are computed per resource and a search over 10,000 rows takes 2 s instead of 80 ms.
- Every sort ends with the id, so pages never repeat or skip a row.

## Counts

- **`viewCount` and `downloadCount` change through raw SQL only.** An update through Prisma also sets `updatedAt`, and an approval of the version a moderator read would fail.
- **Views:** `RecentViewsService` counts once per resource, IP, `User-Agent` and Vietnamese day, in process memory with salted digests (developer's choice, 2026-12-22). A restart forgets them, several processes would count separately, and behind a proxy `TRUST_PROXY` must be right or everyone shares one IP. A script that changes its `User-Agent` can inflate the number: never rank by it.
- **Downloads** count people: the row in `ResourceDownload` and the counter change in one statement. Not the uploader, only while `APPROVED`. A failed count is logged and the link is still returned. Deleting an account removes its rows but not its share of the counter.
- `hasSolution` is computed when reading, so it cannot drift.

## File links

- `fileLink` serves `preview` (inline, PDF and images) and `download`. `APPROVED`: anyone; other statuses: the uploader and staff; everyone else `NOT_FOUND`. A file that is not `CLEAN` is never served, not even to staff.
- Links live 5 minutes, carry the original name and the **stored** type, and are never logged.
- `preview` is `@Public()`, and the auth guard does not read the token on public routes, so today it treats everyone as a guest: files that are not public open through `download` only.

## Easy to get wrong

- The rejection reason comes from the latest `REJECTED` review, read through the relation. Reviews belong to `moderation`: never write them from here.
- `examTerm` is allowed only for `EXAM`, checked in the service because `PATCH` does not carry the type.
- Limits: 10 submissions per hour per user (`SUBMIT_LIMIT`). The throttler runs before validation, so invalid requests count too.
