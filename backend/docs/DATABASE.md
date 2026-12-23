# DATABASE.md — STU HUB

> PostgreSQL 17 + Prisma ORM 7, used from NestJS 11 via the repository pattern.
> **Source of truth:** `backend/prisma/schema.prisma`. This file explains intent, relationships and rules
> that the schema cannot express. If they disagree, the schema wins for columns; fix this file in the same PR.

---

## 1. Rules for Claude (read first)

- **Never** run `prisma migrate reset`, `prisma db push`, `DROP`, `TRUNCATE` or bulk `DELETE` without explicit human approval.
- **Never** edit a migration that is already committed. Create a new one.
- **Never** touch `DATABASE_URL` in `.env` or point commands at a non-local database.
- Only repositories (`*.repository.ts`) import the Prisma client. Services call repositories, never `prisma.*`.
- Schema change = edit `schema.prisma` → `npx prisma migrate dev --name <verb_noun>` → `npx prisma generate` → update this file if an entity, enum, relation or rule changed.
- Money is integer VND. Times are `timestamptz` (UTC); every `PrismaPg` adapter gets `options: PG_SESSION_OPTIONS` (`core/prisma/prisma.constants.ts`), otherwise times are stored hours off. No floats for money or scores that are summed.

## 2. Naming conventions

| Thing | Convention | Example |
|---|---|---|
| Prisma model | PascalCase, singular | `ResourceFile` |
| DB table | snake_case, plural via `@@map` | `resource_files` |
| Prisma field | camelCase | `facultyId` |
| DB column | snake_case via `@map` | `faculty_id` |
| Enum type / values | PascalCase / UPPER_SNAKE | `ResourceStatus.PENDING` |
| Primary key | `id String @id @default(uuid(7)) @db.Uuid` | |
| Foreign key | `<relation>Id` | `uploaderId` |
| Index (DB name) | Prisma default, don't hand-name | |
| Booleans | `is`/`has` prefix | `isAnonymous` |
| Timestamps | `createdAt`, `updatedAt` on every mutable table | |
| Migration name | `snake_case` verb + noun | `add_quiz_cache` |

Model template:

```prisma
model Subject {
  id        String      @id @default(uuid(7)) @db.Uuid
  facultyId String      @map("faculty_id") @db.Uuid
  code      String      @unique
  name      String
  slug      String
  kind      SubjectKind
  createdAt DateTime    @default(now()) @map("created_at") @db.Timestamptz(3)
  updatedAt DateTime    @updatedAt @map("updated_at") @db.Timestamptz(3)

  faculty   Faculty     @relation(fields: [facultyId], references: [id], onDelete: Restrict)
  resources Resource[]

  @@unique([facultyId, slug]) // also serves lookups by facultyId
  @@map("subjects")
}
```

Prisma 7 setup: generator `prisma-client` with explicit `output`, DB URL in `prisma.config.ts` (not in `schema.prisma`), `@prisma/adapter-pg` driver adapter, `.env` loaded manually.

## 3. Entities by feature

Only key fields are listed. Every table also has `id`, `createdAt` (and `updatedAt` if mutable).

### 3.1 Auth & users

| Model | Key fields | Notes |
|---|---|---|
| `User` | `email` (unique, stored lowercase), `passwordHash`, `displayName`, `facultyId?` → `Faculty` (`Restrict`), `role` (`USER`/`MODERATOR`/`ADMIN`), `status` (`ACTIVE`/`BANNED`), `isTrusted`, `emailVerifiedAt?` | Any email allowed. Disposable domains blocked in service, not DB. `passwordHash` is bcrypt, never returned or logged; rows created before passwords existed hold `!no-password`, which no password matches, until the seed sets one. `facultyId` is null only for the seeded admin; students pick one of the 8 faculties, never `CHUNG`. Any `MODERATOR` can review every upload; there is no per-faculty scope. |
| `OtpCode` | `email`, `codeHash`, `purpose` (`VERIFY_EMAIL`/`RESET_PASSWORD`), `expiresAt`, `attempts`, `consumedAt?`, `ipAddress` | `codeHash` is HMAC-SHA256 with `OTP_HASH_SECRET`; the plain code is never stored. A code works only for its purpose. Sending a new code sets `expiresAt = now` on the older unused codes of the same email and purpose. Send limits count rows per email/IP in a time window. |
| `RefreshToken` | `userId`, `tokenHash` (unique), `familyId`, `expiresAt`, `revokedAt?`, `userAgent?` | Rotation: reuse of a revoked token revokes the whole `familyId`. |

**Refresh token use cases**

| Action | What happens |
|---|---|
| Sign in | New row with a new `familyId` |
| Refresh | Find by `tokenHash` (HMAC-SHA256); if valid, set `revokedAt` and insert a new row with the same `familyId`, in one transaction holding an advisory lock on the family |
| Token replaced less than 10 s ago, family still has an active token | Accepted as a refresh (lost response, page reload): the family's active token is revoked and a new one inserted |
| Revoked token used again otherwise | Set `revokedAt` on the whole `familyId` |
| Sign out | Set `revokedAt` on the whole `familyId` (this device) |
| Sign out everywhere, ban | Set `revokedAt` on every row of the `userId` |

A daily job deletes `RefreshToken` rows past `expiresAt` and `OtpCode` rows older than 24 hours. Don't delete revoked tokens before they expire: they are needed to detect reuse.

### 3.2 Catalog

| Model | Key fields | Notes |
|---|---|---|
| `Faculty` | `code` (unique), `name`, `slug` (unique), `isGeneral` | 9 seeded rows: the 8 faculties plus one fixed row `code = "CHUNG"` ("Môn chung", `isGeneral = true`) that owns subjects shared by all faculties (Toán cao cấp, Triết...). |
| `Subject` | `facultyId`, `code` (unique, readable, e.g. `TOAN_CAO_CAP`), `name`, `slug`, `kind` (`THEORY`/`PRACTICAL`/`BOTH`) | `kind` decides AI quiz (theory) vs labs/solutions (practical); `BOTH` gets both. Shared subjects belong to the `CHUNG` faculty, so `facultyId` is never null. |
| `Lecturer` | `facultyId`, `name` | Used as an exam filter. |

### 3.3 Resources (exams, documents, labs)

One table for all three types, so search, moderation, comments and reports work the same way.

| Model | Key fields | Notes |
|---|---|---|
| `Resource` | `type` (`EXAM`/`DOCUMENT`/`LAB`), `subjectId`, `uploaderId?`, `title`, `description?`, `academicYear` (e.g. `2024`), `semester?` (1/2/3), `examTerm?` (`MIDTERM`/`FINAL`/`OTHER`), `lecturerId?`, `status` (`PENDING`/`APPROVED`/`REJECTED`/`REMOVED`), `approvedAt?`, `removalReason?`, `removedAt?`, `removedById?`, `ratingAvg`, `ratingCount`, `viewCount`, `downloadCount`, `searchVector` (tsvector) | `examTerm` only for `EXAM`. `uploaderId` is null once the uploader deleted their account. `removalReason`, `removedAt`, `removedById` are set together when a moderator removes an `APPROVED` resource (`removedById` → `User`, `SetNull`); a review row cannot hold this, because its decision is only `APPROVED`/`REJECTED` and never changes. `ratingAvg` is `Decimal(3,2)`: convert it to a number in the DTO. `ratingAvg/Count` are denormalized caches, updated in the same transaction as `DocumentRating`. `viewCount` and `downloadCount` change through raw SQL only, because Prisma would also change `updatedAt`, the version a moderator approves. |
| `ResourceFile` | `resourceId`, `r2Key` (unique), `originalName`, `mimeType`, `fileKind` (`PDF`/`IMAGE`/`ZIP`/`DOCX`/`PPTX`), `sizeBytes` (BigInt), `sha256`, `dedupeKey?` (unique), `pageCount?`, `scanStatus` (`PENDING`/`CLEAN`/`INFECTED`) | `dedupeKey` = `sha256` while the file blocks duplicates across the whole site, null once it may be uploaded again (see section 6). `pageCount`: PDF = pages, image = 1, PPTX = slides, DOCX = 1 (no fixed pages), ZIP = null. |
| `ResourceFilePage` | `fileId`, `pageNumber` (from 1), `text` | `@@unique([fileId, pageNumber])`. OCR/extracted text per page, so a quiz can use any page range. Generated once per file. |
| `DocumentRating` | `userId`, `resourceId`, `stars` (1–5) | PK `(userId, resourceId)`. Only for `DOCUMENT` (service check). |
| `ResourceDownload` | `userId`, `resourceId` | PK `(userId, resourceId)`: one row per person, inserted in the same statement that adds to `downloadCount`. |
| `SavedResource` | `userId`, `resourceId` | PK `(userId, resourceId)`. Max 500 public ones per user (service check). The row stays when the resource is hidden. |
| `Notification` | `userId`, `type`, `resourceId`, `solutionId?`, `commentId?`, `reason?`, `groupKey?`, `count`, `occurredAt`, `readAt?` | Written in the transaction of the event. Unread rows with the same `groupKey` (`comment:<item>`, `reply:<comment>`) are one row: `INSERT ... ON CONFLICT DO UPDATE`. `occurredAt` = latest event, the sort key and what `read-all` compares. |

### 3.4 Solutions & discussion

| Model | Key fields | Notes |
|---|---|---|
| `Solution` | `resourceId`, `authorId?`, `requestedById?`, `source` (`COMMUNITY`/`AI`), `contentMd`, `status` (`PENDING`/`APPROVED`/`REJECTED`/`REMOVED`), `score` | `authorId` is null when `source = AI` or when the author deleted their account, so detect AI by `source`, never by `authorId`. UI must label AI solutions. `requestedById` = who asked for an AI solution, used only for the daily limit. `score` = cached sum of votes, sort key ("best on top"). `removalReason?`, `removedAt?`, `removedById?`: set when `REMOVED`; no reason when the author removed it. |
| `SolutionImage` | `solutionId`, `r2Key` (unique), `mimeType`, `sizeBytes` (BigInt), `sha256`, `position`, `scanStatus` (`PENDING`/`CLEAN`/`INFECTED`) | Optional: up to 5 images per solution (e.g. photos of handwritten work). `position` starts at 0; `@@unique([solutionId, position])`, so an edit first moves the kept images to free places (+1000), then to their new ones. |
| `SolutionVote` | `userId`, `solutionId`, `value` (+1/−1) | PK `(userId, solutionId)`. Change vote = update row and `score` in one transaction. |
| `Comment` | `resourceId`, `solutionId?`, `authorId?`, `parentId?`, `body`, `deletedAt?` | Threaded via `parentId` (self relation). Max depth 2 enforced in service. Soft delete keeps thread shape and the `body` (never returned; evidence for reports). `authorId` is null once the author deleted their account. |

### 3.5 AI quiz & practice

| Model | Key fields | Notes |
|---|---|---|
| `Quiz` | `resourceId`, `fileId`, `pageFrom`, `pageTo`, `label?` (e.g. "Chương 3"), `createdById?`, `model` (e.g. `gemini-2.5-flash`), `promptVersion`, `status` (`GENERATING`/`READY`/`FAILED`) | Many quizzes per document, one per **scope** (file + page range). `@@unique([fileId, pageFrom, pageTo, promptVersion])`: the same scope is generated once and cached for everyone. Default scope is the whole document = `1..pageCount`; users may pick a smaller range. `pageFrom/pageTo` are NOT NULL (Postgres treats NULLs as distinct in unique indexes). `label` is display only, not part of the key. |
| `QuizQuestion` | `quizId`, `position`, `question`, `options` (`String[]`, exactly 4), `correctIndex` (0–3), `explanation?` | `@@unique([quizId, position])`. Length 4 checked in service + DB CHECK. |
| `QuizAttempt` | `userId`, `quizId`, `answers` (Json), `correctCount`, `total`, `finishedAt?` | |
| `ExamKey` | `resourceId` (unique), `model`, `promptVersion`, `status` (`GENERATING`/`READY`/`FAILED`) | Question set and answer key of an `EXAM`, generated once and shared. |
| `ExamQuestion` | `examKeyId`, `position`, `type` (`MCQ`/`ESSAY`), `question`, `options` (`String[]`, empty for `ESSAY`), `correctIndex?`, `modelAnswer?`, `answerSource` (`FILE`/`AI`/`MODERATOR`), `maxPoints` (Int) | `@@unique([examKeyId, position])`. `MCQ` has exactly one correct option; questions with several correct options are stored as `ESSAY`. |
| `MockExamAttempt` | `userId`, `resourceId`, `durationSec`, `startedAt`, `submittedAt?`, `status` (`IN_PROGRESS`/`GRADING`/`GRADED`/`FAILED`), `usesAiGrading`, `correctCount?`, `score?` (Int) | Timed mock exam on an `EXAM`. `usesAiGrading` = exam has essay questions, used for the daily limit. No usable `ExamKey` → ends as `GRADED` with `score` null. Progress page = aggregates of the two attempt tables, no separate progress table. |
| `MockExamAnswer` | `attemptId`, `questionId`, `selectedIndex?`, `answerText?`, `points?` (Int), `feedback?` | `@@unique([attemptId, questionId])`. |

Exam points are integers in hundredths: 7.5 points = `750`, full score = `1000`. The `maxPoints` of one exam sum to exactly 1000; give rounding leftovers to the last question.

### 3.6 Moderation & reports

| Model | Key fields | Notes |
|---|---|---|
| `ModerationReview` | `resourceId?`, `solutionId?`, `aiRiskLevel?` (`LOW`/`MEDIUM`/`HIGH`), `aiRiskScore?` (0–100 Int), `aiReasons?` (Json), `reviewerId?`, `decision?` (`APPROVED`/`REJECTED`), `reason?`, `decidedAt?` | One row per submission, created pending (`decision` null) at upload. Approve/reject **updates** that row; once decided it is never changed. AI fields stay null if Gemini failed; a human still reviews. Exactly one target set (DB CHECK). Every upload gets a row, trusted users included (they only get queue priority). |
| `Report` | `reporterId?`, `resourceId?`, `solutionId?`, `commentId?`, `reason` (`WRONG_CONTENT`/`COPYRIGHT`/`SPAM`/`OFFENSIVE`/`OTHER`), `details?`, `status` (`OPEN`/`RESOLVED`/`DISMISSED`), `resolvedById?`, `resolvedAt?` | Exactly one target set (DB CHECK). |

### 3.7 Donations & transparency

| Model | Key fields | Notes |
|---|---|---|
| `Donation` | `amountVnd` (Int), `method` (`VIETQR`/`MOMO`), `reference` (unique), `donorName?`, `message?`, `isAnonymous`, `receivedAt`, `recordedById?` | Entered/confirmed by admin. `recordedById` is always set on creation; null only once that admin deleted their account. Public page hides name if `isAnonymous`. |
| `CostRecord` | `category` (`HOSTING`/`STORAGE`/`AI`/`DOMAIN`/`EMAIL`/`OTHER`), `amountVnd`, `periodMonth` (Date, 1st of month), `description`, `receiptUrl?` | Shown publicly next to donations. |

## 4. ERD

```mermaid
erDiagram
  User ||--o{ RefreshToken : has
  Faculty ||--o{ Subject : has
  Faculty ||--o{ Lecturer : has
  Faculty |o--o{ User : studies
  Subject ||--o{ Resource : has
  Lecturer |o--o{ Resource : teaches
  User |o--o{ Resource : uploads
  Resource ||--|{ ResourceFile : contains
  ResourceFile ||--o{ ResourceFilePage : "text per page"
  Resource ||--o{ Solution : has
  Resource ||--o{ Comment : has
  Resource ||--o{ DocumentRating : rated
  Resource ||--o{ ResourceDownload : downloaded
  Resource ||--o{ SavedResource : saved
  User ||--o{ Notification : receives
  Resource ||--o{ Notification : about
  Resource ||--o{ Quiz : "quizzes by scope"
  ResourceFile ||--o{ Quiz : "page range of"
  Quiz ||--|{ QuizQuestion : has
  Quiz ||--o{ QuizAttempt : ""
  Resource ||--o| ExamKey : "answer key"
  ExamKey ||--o{ ExamQuestion : has
  Resource ||--o{ MockExamAttempt : ""
  MockExamAttempt ||--o{ MockExamAnswer : has
  ExamQuestion ||--o{ MockExamAnswer : answered
  Solution ||--o{ SolutionVote : has
  Solution ||--o{ SolutionImage : "optional images"
  Solution ||--o{ Comment : discussed
  Comment ||--o{ Comment : replies
  Resource ||--o{ ModerationReview : reviewed
  Solution ||--o{ ModerationReview : reviewed
  User |o--o{ Report : files
```

## 5. Key relationships & delete behaviour

| Relation | onDelete | Why |
|---|---|---|
| Faculty → Subject → Resource | `Restrict` | Catalog is never hard-deleted. |
| Faculty → User | `Restrict` | A faculty with students cannot be deleted. |
| Resource → ResourceFile, Quiz, Comment, Solution, Rating | `Cascade` | Normal removal = `status = REMOVED`. Hard delete only for withdrawn submissions (section 6), account deletion and admins. |
| ResourceFile → ResourceFilePage, Quiz | `Cascade` | Derived from the file. |
| Solution → SolutionImage, SolutionVote, Comment | `Cascade` | Same as above. |
| Resource / Solution / Comment → ModerationReview, Report (as target) | `Cascade` | `SetNull` would break the "exactly one target" CHECK. |
| User → Resource / Solution / Comment / Report (as reporter) | `SetNull` | Content outlives a deleted account. Banning never deletes: use `status = BANNED`. |
| User → RefreshToken, attempts, votes, ratings, downloads, saved resources, notifications | `Cascade` | Personal data, removed with the account. Recompute the vote and rating counters first (see below); `downloadCount` stays as it is. |
| Resource → ExamKey → ExamQuestion; Resource → QuizAttempt (via Quiz), MockExamAttempt | `Cascade` | Derived from the resource. |
| MockExamAttempt / ExamQuestion → MockExamAnswer | `Cascade` | Correct an answer key by updating questions, never by deleting and recreating them. |
| User → Solution (as `requestedBy`) | `SetNull` | The AI solution stays for everyone. |
| Comment → parent Comment | `Cascade` | |
| ModerationReview / Report → reviewer; Resource → removedBy | `SetNull` | Keep audit history. |
| Quiz → createdBy User | `SetNull` | Cached quiz stays for others after the account is deleted. |
| Donation → recordedBy User | `SetNull` | The donation stays on the transparency page after the admin's account is deleted. |

### Account deletion

Deleting an account removes personal data but keeps approved content, without the author's name.
Service steps, all in one `$transaction`:

1. Refuse if `status = BANNED` (prevents delete and re-register).
2. Delete the user's votes and ratings, then recompute `score`, `ratingAvg` and `ratingCount` on the affected rows.
3. Comments: clear `body` and set `deletedAt`; keep the row so other people's replies survive.
4. Delete their `PENDING`/`REJECTED` resources and solutions, except resources with an `INFECTED` file.
5. Delete their `OtpCode` rows by email (no foreign key), then the `User` row. Cascades remove tokens and attempts; `SetNull` detaches everything that is kept.

After commit, delete the R2 objects of the rows removed in step 4.

- Kept: `APPROVED` content (UI shows "Người dùng đã xóa"), and `REMOVED` or `INFECTED` resources so their files stay blocked.
- Removing approved content on request is an admin action (`status = REMOVED`).

## 6. Business rules the DB must help enforce

- Public queries only return `Resource.status = APPROVED` and `Solution.status = APPROVED`. Repositories expose `findPublic*` methods that add this filter; don't hand-write it in services.
- Subject lists for a faculty = its own subjects plus those of the `isGeneral` faculty.
- Upload: files arrive in R2 `staging/`. Copy to the final key, compute `sha256` on the copy before creating any row, and store it in `dedupeKey` too (flow: `docs/API_SPEC.md` §7). If that `dedupeKey` exists → reject as duplicate (unique violation `P2002` is the final guard).
- Withdraw: an uploader may hard-delete their own resource while `PENDING` or `REJECTED` and no file is `INFECTED`; authors may do the same with `PENDING`/`REJECTED` solutions. Delete the R2 objects after commit.
- Editing a solution: if it is still `PENDING`, clear the AI fields of its open review and score it again; if already decided, create a new pending `ModerationReview`.
- Re-upload: rejecting a resource sets `dedupeKey = null` on its files in the same transaction, so the file can be submitted again as a new resource. `INFECTED` files and files of `REMOVED` resources keep `dedupeKey` and stay blocked.
- A resource or community solution becomes `APPROVED` only by setting `decision = APPROVED` on its pending `ModerationReview`. Update with `WHERE decision IS NULL` so two reviewers cannot both decide. Status change + review update in one `$transaction`.
- **Only exception:** solutions with `source = AI` have no `ModerationReview`. Insert the row as `PENDING` (empty `contentMd`, `requestedById` set) to claim the resource, call Gemini, then set the content and `APPROVED`. On failure delete the row, or set it back to `REMOVED` if it was a regeneration. A row still `PENDING` after 10 minutes may be reclaimed like a quiz.
- AI solution limit: max 6 new per user per day (counted from `solutions.requested_by_id`).
- `ExamKey` is generated once per exam with the same claim, retry and 10-minute reclaim rules as `Quiz`. Save the key as `READY` and its questions in one transaction.
- Mock exams: `MCQ` is graded from the stored key, `ESSAY` with one Gemini call per attempt. Save all answer points, `score` and `status = GRADED` in one transaction. Max 3 attempts with `usesAiGrading` per user per day. Later key corrections don't change graded attempts.
- "Per day" = calendar day in `Asia/Ho_Chi_Minh`.
- Approval also requires every `ResourceFile` / `SolutionImage` of the target to have `scanStatus = CLEAN`, checked in the same transaction.
- Approving a resource also requires `updated_at` to be the value the moderator read, in the same `WHERE`: an edit in between makes it fail.
- Virus scan results are written only while `scanStatus = PENDING`. An `INFECTED` file gets `dedupeKey = sha256` back if a rejection had cleared it. An infected file of a `PENDING` resource rejects it in one transaction: review `REJECTED` with `reviewerId = null`, resource `REJECTED`, `dedupeKey = null` on its other files.
- Solutions: approving also needs an `APPROVED` resource and the `updated_at` the moderator read, in the same `WHERE`. An edit locks the solution first, then touches its review, as a decision does. A vote locks the solution row (`FOR UPDATE`) before it reads the old vote.
- Removal of a resource: `APPROVED` → `REMOVED` with `WHERE status = 'APPROVED'`, setting `removalReason`, `removedAt`, `removedById`. Files keep `dedupeKey`. A CHECK (`resources_removal_check`) keeps `removal_reason` and `removed_at` both set or both null.
- Reports: `REMOVE_TARGET` removes the item first, then locks its open reports in id order and closes them, in one transaction. A new report locks its item (`FOR UPDATE`) before the insert, so none is added to an item being removed.
- OCR runs once per file: if `ResourceFilePage` rows exist, use them and don't call Gemini. Insert all pages of a file in one transaction so partial results are never cached.
- Quiz is generated at most once per scope (`fileId + pageFrom + pageTo + promptVersion`): look up the scope first and return the cached quiz if `READY`; otherwise insert `Quiz(status = GENERATING)`. The unique key stops parallel generation (`P2002` = someone else is generating, wait for it). `FAILED` rows may be retried by updating the same row. A row still `GENERATING` 10 minutes after `updatedAt` is stuck and may be reclaimed. Both use one conditional update (`WHERE id = ? AND status = ? AND updated_at = ?`), so only one request wins.
- Scope rules (service): `1 <= pageFrom <= pageTo <= pageCount`, no page limit per quiz, max 6 new quizzes per user per day (counted from `quizzes.created_by_id`, `FAILED` excluded; a retry sets `createdById` to the user who retries). No quiz when `pageCount` is null (ZIP). For long documents the service splits the text over several Gemini calls and saves one quiz.
- OTP: max 5 verify `attempts` per code; expire after 10 min; send limits counted from `otp_codes` (per email and per IP).
- Votes, ratings: cached counters (`score`, `ratingAvg`, `ratingCount`) are updated in the same transaction as the vote/rating row.

## 7. Indexes

| Table | Index | Query it serves |
|---|---|---|
| `resources` | `(subject_id, type, status, academic_year DESC)` | Subject page tabs + year list |
| `resources` | `(status, created_at)` | Moderation queue, newest public resources |
| `resources` | GIN `search_vector` | Full-text search on title and description alone (`unaccent` + `simple` config for Vietnamese). `GET /resources?q=` does not use it: it adds the subject's words and the year to the vector, so it reads every approved row that passes the other filters (up to about 80 ms for 10,000, measured 2026-12-22). If that gets slow, store all the words in one column |
| `resources` | `(lecturer_id)`, `(uploader_id)`, `(removed_by_id)` | Filters, "my uploads", account deletion |
| `resource_files` | unique `dedupe_key`, unique `r2_key`, `(sha256)`, `(resource_id)` | Dedupe, file lookup |
| `resource_file_pages` | unique `(file_id, page_number)` | Text of a page range |
| `solutions` | `(resource_id, status, score DESC)` | Best solution first |
| `solutions` | unique `(resource_id) WHERE source = 'AI'` (raw SQL), `(requested_by_id, created_at)` | One AI solution per resource, daily limit |
| `solutions` | `(author_id)`, `(removed_by_id)` | "My solutions", account deletion |
| `solution_votes`, `document_ratings` | `(solution_id)`, `(resource_id)` | Recompute cached counters |
| `resource_downloads`, `saved_resources` | `(resource_id)` | Cascade when a resource is deleted |
| `notifications` | `(user_id, occurred_at DESC)`; `(occurred_at)`; `(resource_id)`, `(solution_id)`, `(comment_id)` | A user's list; daily clean-up; cascades |
| `lecturers` | `(faculty_id)` | Lecturer filter |
| `solution_images` | unique `r2_key`, unique `(solution_id, position)` | Images of a solution in order |
| `comments` | `(resource_id, created_at)`, `(parent_id)`, `(solution_id)`, `(author_id)` | Threads, comments of a solution, account deletion |
| `otp_codes` | `(email, created_at)`, `(ip_address, created_at)` | Rate limiting |
| `refresh_tokens` | unique `token_hash`, `(user_id)`, `(family_id)` | Rotation / revoke |
| `moderation_reviews` | `(decision, created_at)`, `(resource_id)`, `(solution_id)` | Pending reviews, review history of an item |
| `reports` | unique `(reporter_id, resource_id)`, `(reporter_id, solution_id)`, `(reporter_id, comment_id)`, each `WHERE status = 'OPEN'` (raw SQL) | One open report per user and item |
| `reports` | `(status, created_at)`, `(resource_id)`, `(solution_id)`, `(comment_id)` | Open reports, existing report on an item |
| `quizzes` | unique `(file_id, page_from, page_to, prompt_version)`, `(resource_id, status)`, `(created_by_id, created_at)` | Cache lookup, list quizzes of a document, per-user generation limit |
| `quiz_attempts`, `mock_exam_attempts` | `(user_id, created_at)` | Progress page, daily limit of AI-graded exams |
| `quiz_attempts`, `mock_exam_attempts` | `(quiz_id)`, `(resource_id)` | Cascade from a quiz or an exam |
| `exam_keys` | unique `resource_id` | Key lookup, stops parallel generation |
| `exam_questions` | unique `(exam_key_id, position)` | Questions in order |
| `mock_exam_answers` | unique `(attempt_id, question_id)`, `(question_id)` | Answers of an attempt, cascade from a question |

Add an index only for a real query, and name that query in this table.

## 8. Things Prisma can't express (raw SQL in migrations)

Create with `npx prisma migrate dev --create-only`, add SQL, then apply:

- **Advisory locks (no schema object).** `pg_advisory_xact_lock(hashtextextended('account:' || email, 0))` serialises sign-up and code sending for one email; `'refresh:' || familyId` serialises refreshes of one session. Both are released at commit.
- Vietnamese search: "toan cao cap" must match "Toán cao cấp". A generated column only accepts `IMMUTABLE` functions and `unaccent()` is `STABLE`, so wrap it. The `search_vector` generated column must call the wrapper, never `unaccent()` directly. In `schema.prisma` the field is `Unsupported("tsvector")?` with a `@default(dbgenerated("..."))` holding the expression exactly as PostgreSQL reports it; without it every new migration tries to alter the column and fails. Change both together. The wrapper the column calls is `immutable_search_text` (migration `split_search_words`): `immutable_unaccent`, then `-`, `_`, `.` and `/` become spaces, because PostgreSQL reads "2023-2024" as `2023` and `-2024` and "HK1/2023" as one file path. Queries must use the same function on the search text: `search_vector @@ plainto_tsquery('simple', immutable_search_text($1))`. If the unaccent dictionary ever changes, rebuild the column.

  ```sql
  CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA public;

  CREATE FUNCTION immutable_unaccent(text) RETURNS text
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  AS $$ SELECT public.unaccent('public.unaccent'::regdictionary, $1) $$;

  CREATE FUNCTION immutable_search_text(text) RETURNS text
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  AS $$ SELECT translate(public.immutable_unaccent($1), '-_./', '    ') $$;
  ```
- One open report per user and item: `reports_one_open_per_resource`, `reports_one_open_per_solution`, `reports_one_open_per_comment`, unique on `reporter_id` and the target `WHERE status = 'OPEN'`.
- One unread notification per group: `notifications_one_unread_per_group`, unique on `(user_id, group_key)` `WHERE read_at IS NULL`.
- One AI solution per resource: `CREATE UNIQUE INDEX solutions_one_ai_per_resource ON solutions (resource_id) WHERE source = 'AI';`
- CHECK constraints: exactly one target on `moderation_reviews` and `reports`; `removal_reason` and `removed_at` set together on `resources`; `removal_reason` only with `removed_at` on `solutions` (`solutions_removal_check`); `cardinality(options) = 4` and `correct_index BETWEEN 0 AND 3` on `quiz_questions`; `stars BETWEEN 1 AND 5`; `page_from >= 1 AND page_to >= page_from` on `quizzes`; `value IN (-1, 1)`; `score BETWEEN 0 AND 1000` on `mock_exam_attempts`; on `exam_questions`, `MCQ` needs `correct_index >= 0 AND correct_index < cardinality(options)`.

The migration `add_passwords_and_faculty` adds `password_hash` with a temporary default `'!no-password'` for existing rows, then drops the default.

All of the above (except the advisory locks, which live in the auth repositories, `immutable_search_text`, the removal CHECKs and the report indexes, which are in `add_open_report_uniqueness`) are in the migration `add_search_and_constraints`, tested in `backend/test/database.e2e-spec.ts`. List each new raw-SQL object here, because `schema.prisma` won't show it. After writing raw SQL, run `npx prisma migrate dev` again: it must report "Already in sync".

## 9. Migrations

- Local: `npx prisma migrate dev --name <name>`. CI/production: `npx prisma migrate deploy` only.
- One logical change per migration. Commit `schema.prisma` and the migration folder together.
- Before proposing a migration, apply it to a fresh local/throwaway DB and run tests.
- Destructive change (drop/rename column, change type): expand → migrate data → contract, across separate migrations/deploys. Prisma treats a rename as drop + add, so edit the SQL to `RENAME COLUMN`.
- **`pgboss` schema:** `pg-boss` creates and migrates its own schema `pgboss` in the same database when the app starts. Prisma manages only `public`, so `prisma migrate` neither sees nor changes it. Never edit its tables by hand; to drop it on a throwaway database, stop the app first. E2e tests replace the jobs service with a fake, so `_test` normally has no `pgboss` schema.
- Seed (`prisma/seed.ts`): 8 faculties + the `CHUNG` row, two sample shared subjects, one admin if `SEED_ADMIN_EMAIL` is set. Safe to run again. Run `npx prisma db seed` manually (Prisma 7 doesn't auto-seed).

## 10. Repository pattern reminder

```ts
// resource.repository.ts — queries only
findPublicBySubject(subjectId: string, type: ResourceType, page: Page) { ... }

// resource.service.ts — rules, never prisma.*
async approve(resourceId: string, reviewerId: string) {
  return this.tx.run(async (tx) => {
    await this.assertAllFilesClean(tx, resourceId); // every scanStatus = CLEAN
    // updates the pending row (decision IS NULL); throws if already decided
    await this.reviews.decidePending(tx, { resourceId, reviewerId, decision: 'APPROVED' });
    await this.resources.setStatus(tx, resourceId, 'APPROVED');
  });
}
```

Repositories accept an optional transaction client so services can compose them in one `$transaction`.
