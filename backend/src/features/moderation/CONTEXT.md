# moderation — context

Decides which uploads become public. Phase 4C covers resources, 5A solutions. Reports live in `features/reports`, which removes items through their own services, not through this module.
Contract: `docs/API_SPEC.md` §6.8. Rules: `docs/BUSINESS_RULES.md` §4. Tables: `backend/docs/DATABASE.md` §3.6 and §6.

## Two modules

- **`SubmissionModule`** is the only writer of `ModerationReview` and knows no other feature. `resources` uses it to open a review and for the system's rejection.
- **`ModerationModule`** holds the `/mod` routes. It depends on `SubmissionModule`, `ResourcesModule` and `SolutionsModule`, never the other way round (`ARCHITECTURE.md` §5).

## Rules

- **Only a person approves.** The system's one decision is rejecting a submission the scanner reports, infected or impossible to look into (`ResourceScanService`, `SolutionScanService`): `reviewerId = null`, reason "File có mã độc hoặc không quét được".
- **Every file must be `CLEAN` to approve.** Checked before, for a clear error, and again inside the update itself. No setting skips the scan.
- **A moderator approves the version they read.** `approve` takes the detail's `updatedAt` and checks it inside the update; after an edit, or a scan result that came in since, the answer is `INVALID_STATE`. Rejecting needs no version. Anything that later writes to a `PENDING` resource changes `updatedAt` too.
- **Nobody decides their own submission**, admins included. Removing one's own resource is allowed: it takes content down.
- **Resource and review change in one transaction**, both conditional (`status = PENDING`, `decision IS NULL`). When either changes nothing, all rolls back: `INVALID_STATE`. That is what the slower of two moderators gets.
- **Order inside the transaction: resource first, then review**, here and in the scan job. Another order could deadlock.
- **A decided review never changes.** A removal is therefore stored on the resource (`removal_reason`, `removed_at`, `removed_by_id`).
- **Rejecting frees `dedupeKey`** of the files that are not `INFECTED`, so the uploader can send them again. Removing keeps it.
- Rejecting is allowed before the scan ends; the scan still runs, and an infected file is blocked again.
- Responses hold no email, `r2Key`, `sha256` or `dedupeKey`.

## Solutions

- `SolutionModerationService` follows the rules above: version read, own submission refused, one transaction, solution first and then its review.
- Approving needs every image `CLEAN` (`SCAN_NOT_CLEAN`) and an `APPROVED` resource. Solutions of a hidden resource are left out of the queue; rejecting them still works.
- AI solutions have no review, so they can be removed but never approved or rejected.
- The notification about a decision is written by `resources` and `solutions` in `markApproved`, `markRejected` and `markRemoved`, in the same transaction; `moderation` only passes the reason on.
- One review per edit after a decision: the history of a solution can be long.

## Easy to get wrong

- The queue is SQL by hand: the trusted flag comes from the uploader or the author, and PostgreSQL would sort a missing one first without `COALESCE`.

- `riskLevel` filters on a score that is empty until phase 6: any value gives an empty list.
- Every `/mod` route needs `@Roles('MODERATOR', 'ADMIN')`; the guard then reads the role from the database.
