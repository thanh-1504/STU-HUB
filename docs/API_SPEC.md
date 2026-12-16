# API_SPEC.md — STU HUB

> NestJS 11 REST API. Base URL: `/api/v1`. JSON only; files go straight from the browser to R2 (§7).
> **This file is the single source of truth for:** response envelope, error codes, auth flow, pagination, and the endpoint list.
> Field-level request/response shapes live in the DTOs and in the generated OpenAPI doc (`@nestjs/swagger`, served at `/api/docs` in dev only).
> If this file and the code disagree on the envelope or error codes, the code is wrong. On DTO fields, the code wins; fix this file in the same PR.
> DB entities and names: see `backend/docs/DATABASE.md`. Product behaviour and limits: see `docs/BUSINESS_RULES.md`.

---

## 1. Rules for Claude (read first)

- Every endpoint returns the envelope in §2. Never return a bare object or array, never `res.send()` by hand. A global interceptor wraps success; a global exception filter builds errors.
- Throw `AppException(ErrorCode.X, details?)` from services. Never throw raw `HttpException` with free text, never leak Prisma errors (`P2002` → `CONFLICT`/`DUPLICATE_FILE`, `P2025` → `NOT_FOUND` in the filter).
- Layers: controller (HTTP + DTO validation) → service (business rules) → repository (Prisma). Controllers never call repositories; services never call `prisma.*`.
- Every input has a Zod DTO (`nestjs-zod`, `z.strictObject`), so unknown fields are rejected. A global Zod pipe turns failures into `VALIDATION_FAILED`.
- Every route is authenticated by default (global guard). Public routes must say `@Public()`. Role routes use `@Roles(...)`.
- Public reads return only `APPROVED` content. Never expose `PENDING/REJECTED` content except to its uploader/author or moderators.
- Never return: `codeHash`, `tokenHash`, `r2Key`, `sha256`, `dedupeKey`, `requestedById`, a reporter's identity to the author, or other users' email (admin user list excepted).
- Never return `correctIndex`, `modelAnswer` or `explanation` before the quiz attempt or mock exam is submitted (moderator answer-key endpoints excepted).
- New/changed endpoint → update §6 in the same PR.

## 2. Response envelope

Success:

```json
{ "success": true, "data": { }, "meta": { "page": 1, "pageSize": 20, "total": 134, "totalPages": 7 } }
```

- `data`: object or array. `meta`: only on paginated lists (omit otherwise).
- `201` for create, `200` otherwise. `202` when background work was started or is still running: `data` holds the record and its `status`, and the client polls its `GET` endpoint. `204` is not used (delete returns `{ "success": true, "data": null }`).

Error:

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_FAILED",
    "message": "Dữ liệu không hợp lệ",
    "details": [{ "field": "email", "issue": "invalid_format" }]
  }
}
```

- `code`: stable, UPPER_SNAKE, from §3. Frontend switches on `code`, never on `message`.
- `message`: Vietnamese, safe to show users. No stack traces, SQL or internal ids.
- `details`: optional; for validation an array of `{ field, issue }`, where `issue` is the Zod issue code and `field` the path (`files.0.uploadId`); object for others (e.g. `{ "retryAfterSec": 60 }`).

## 3. Error codes

| HTTP | code | When |
|---|---|---|
| 400 | `VALIDATION_FAILED` | DTO validation failed |
| 400 | `INVALID_FILE_TYPE` | Real MIME (magic bytes) not in allowlist, or mismatches extension |
| 400 | `FILE_TOO_LARGE` | File over its size limit (`details.maxBytes`) |
| 400 | `TOO_MANY_FILES` | More files than allowed (`details.maxFiles`) |
| 400 | `UPLOAD_NOT_FOUND` | `uploadId` unknown, expired, not the caller's, or the file was never sent to R2 |
| 400 | `INVALID_PAGE_RANGE` | Quiz scope outside `1..pageCount` |
| 400 | `DISPOSABLE_EMAIL` | Email domain on the blocklist |
| 401 | `UNAUTHENTICATED` | Missing/expired access token |
| 401 | `OTP_INVALID` | Wrong or expired OTP (`details.attemptsLeft`) |
| 401 | `REFRESH_TOKEN_INVALID` | Refresh token missing, expired, revoked or reused (reuse revokes the family) |
| 403 | `FORBIDDEN` | Role/ownership check failed |
| 403 | `ACCOUNT_BANNED` | `User.status = BANNED` |
| 404 | `NOT_FOUND` | Resource missing **or not visible to caller** (don't reveal PENDING items) |
| 409 | `CONFLICT` | Unique violation (generic) |
| 409 | `DUPLICATE_FILE` | `dedupeKey` already taken by a `PENDING` or `APPROVED` resource (`details.resourceId` only if `APPROVED`) |
| 409 | `FILE_BLOCKED` | Same file was removed by a moderator or is infected |
| 409 | `SCAN_NOT_CLEAN` | Approving while a file or image is not `CLEAN` |
| 409 | `ALREADY_REPORTED` | Caller already has an open report on this item |
| 409 | `INVALID_STATE` | Action not allowed in current status (e.g. approve an already approved item) |
| 422 | `AI_UNAVAILABLE` | AI not allowed for this item (e.g. quiz on a `PRACTICAL` subject or a ZIP file, AI solution removed by a moderator) |
| 429 | `RATE_LIMITED` | Throttled (`details.retryAfterSec`, also `Retry-After` header) |
| 429 | `AI_DAILY_LIMIT` | Daily AI limit reached (`details.kind` = `QUIZ` / `AI_SOLUTION` / `MOCK_EXAM`) |
| 500 | `INTERNAL_ERROR` | Anything unexpected (logged with request id) |
| 502 | `AI_PROVIDER_ERROR` | Gemini call failed |
| 502 | `STORAGE_ERROR` | R2 call failed |

Add new codes here first, then to the `ErrorCode` enum. Never reuse a code for a different meaning.

## 4. Conventions

| Topic | Rule |
|---|---|
| Paths | plural kebab-case nouns: `/resources/:id/solutions`. Actions that aren't CRUD: `POST /resources/:id/approve` |
| IDs | UUID v7 strings. Lookup by slug only for faculty/subject (`/faculties/:slug`) |
| JSON fields | camelCase, same names as Prisma fields |
| Dates | ISO 8601 UTC strings (`2026-12-16T07:00:00.000Z`) |
| Money | integer VND (`amountVnd`) |
| Enums | UPPER_SNAKE strings, same as Prisma enums |
| Pagination | `?page=1&pageSize=20` (max 50). Response `meta` as §2 |
| Sorting | `?sort=-createdAt` (`-` = desc). Allowed fields listed per endpoint |
| Filters | plain query params: `?year=2024&semester=1&examTerm=FINAL&lecturerId=...` |
| Search | `?q=` (full-text, unaccent) |
| Versioning | URI `/api/v1`. Breaking change = `/api/v2`, never silently change v1 |
| Request id | `X-Request-Id` header echoed back and logged |

## 5. Auth

- Login = email + OTP. Any email allowed except disposable domains. No passwords.
- **Access token:** JWT (15 min), returned in `data.accessToken`. Frontend keeps it **in memory only** (never localStorage) and sends `Authorization: Bearer <token>`. Claims: `sub` (userId), `role`.
- **Refresh token:** opaque random, 30 days, in cookie `stu_rt` — `HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth`. Stored hashed (`RefreshToken.tokenHash`). Rotated on every refresh; reuse of an old token revokes the whole family.
- `SameSite=Strict` requires the frontend and the API to share one registrable domain (e.g. `stuhub.vn` and `api.stuhub.vn`).
- On page reload the frontend calls `POST /auth/refresh` to get a new access token. **Only one tab may refresh at a time** (Web Locks API, `navigator.locks`), otherwise two tabs send the same token and the second looks like a stolen one.
- **Logout** needs only the cookie, so it works after the access token has expired. It is idempotent: a missing or invalid cookie still returns success.
- **Writes check the database.** For every non-`GET` authenticated request, the guard loads `status` and `role` from the DB, so bans and role changes apply at once. Reads trust the token (up to 15 min late), except `/mod` and `/admin`, which always check the DB. Banning also revokes all refresh tokens of the user.
- OTP: 6 digits, 10 min TTL, max 5 verify attempts per code. Send limit: 1 per 60 s and 5 per hour per email, 50 per hour per IP (a campus may share one IP).
- Roles: `USER` < `MODERATOR` < `ADMIN`. Moderators are not tied to a faculty.

## 6. Endpoints

Auth column: `—` public, `U` logged in, `Own` the owner only, `M` any moderator or admin, `A` admin.
Moderators get `FORBIDDEN` when reviewing their own submissions.

### 6.1 Auth & me

| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | `/auth/otp/send` | — | `{ email }`. Always `200` with same message (don't reveal if email exists), except `DISPOSABLE_EMAIL`. Throttled |
| POST | `/auth/otp/verify` | — | `{ email, code }` → `{ accessToken, user }` + sets refresh cookie. Creates user on first login |
| POST | `/auth/refresh` | cookie | → `{ accessToken }`, rotates cookie |
| POST | `/auth/logout` | cookie | Revokes current refresh token, clears cookie |
| POST | `/auth/logout-all` | U | Signs out every device: revokes all refresh tokens of the user, clears cookie. Access tokens already issued still work for reads up to 15 min |
| GET | `/me` | U | Profile + role |
| PATCH | `/me` | U | `{ displayName }` |
| DELETE | `/me` | U | Delete account (`backend/docs/DATABASE.md` §5). `ACCOUNT_BANNED` if banned |
| GET | `/me/uploads` | U | Own resources, all statuses, with rejection `reason` |
| GET | `/me/solutions` | U | Own solutions, all statuses, with rejection `reason` |
| GET | `/me/progress` | U | Aggregates of quiz + mock exam attempts |

### 6.2 Catalog

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/faculties` | — | The 8 faculties + `CHUNG` (`isGeneral: true`) for shared subjects |
| GET | `/faculties/:slug/subjects` | — | `?q=&kind=THEORY\|PRACTICAL\|BOTH`. Own subjects + shared ones, each with `facultyId` |
| GET | `/subjects/:id` | — | Subject + counts per resource type |
| GET | `/subjects/:id/lecturers` | — | For the filter panel |
| GET | `/subjects/:id/years` | — | Distinct `academicYear` with counts |

### 6.3 Uploads & resources (exams, documents, labs)

| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | `/uploads` | U | `{ purpose: RESOURCE\|SOLUTION_IMAGE, files: [{ name, mimeType, sizeBytes }] }` → `[{ uploadId, url, expiresAt }]`. See §7 |
| GET | `/resources` | — | `?subjectId=&type=EXAM\|DOCUMENT\|LAB&year=&semester=&examTerm=&lecturerId=&q=&sort=-createdAt\|-ratingAvg`. Paginated. APPROVED only |
| GET | `/resources/:id` | — | APPROVED, or any status for Own / M |
| POST | `/resources` | U | Metadata + `files: [{ uploadId, originalName }]` (1–10). Status `PENDING`. See §7 |
| PATCH | `/resources/:id` | Own | Metadata only (not `type`, not files), while `PENDING`; else `INVALID_STATE` |
| DELETE | `/resources/:id` | Own | Withdraw: hard delete while `PENDING` or `REJECTED` and no file is `INFECTED`; else `INVALID_STATE`. Approved resources are removed by moderators (§6.8) |
| GET | `/resources/:id/files/:fileId/preview` | — | → `{ url, expiresAt }`: presigned, 5 min, inline. PDF and images only, else `INVALID_FILE_TYPE`. Same visibility as the resource |
| GET | `/resources/:id/files/:fileId/download` | U | → `{ url, expiresAt }`: presigned, 5 min, as attachment. Same visibility as the resource |
| PUT | `/resources/:id/rating` | U | `{ stars: 1..5 }`, DOCUMENT only, upsert. Not on own document. `DELETE` to remove |
| GET | `/resources/:id/related` | — | Same subject, top 6 |

Files that are not `CLEAN` are never served, not even to their uploader.

### 6.4 Solutions, votes, comments

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/resources/:id/solutions` | — | APPROVED, sorted `-score`; ties: `COMMUNITY` before `AI`, then oldest. Each has `source: COMMUNITY\|AI`; UI must label `AI`. Images as presigned URLs |
| POST | `/resources/:id/solutions` | U | `{ contentMd, images?: [{ uploadId }] }` (max 5 images) → `PENDING`. EXAM and LAB only |
| POST | `/resources/:id/solutions/ai` | U | EXAM and LAB only, one per resource. Exists → `200`. Otherwise `202` with `status: PENDING`, published without review when ready. Removed by a moderator → `AI_UNAVAILABLE` |
| GET | `/solutions/:id` | — | APPROVED, or any status for Own / M. An AI solution still `PENDING` is also visible to logged-in users (status only), for polling; `NOT_FOUND` after a failed generation |
| PATCH | `/solutions/:id` | Own | `{ contentMd?, images? }`. Goes back to `PENDING` for review. Not when `REMOVED` |
| DELETE | `/solutions/:id` | Own | `APPROVED` → `REMOVED`; `PENDING`/`REJECTED` → hard delete |
| PUT | `/solutions/:id/vote` | U | `{ value: 1 \| -1 }` upsert; `DELETE` to remove. Own solution allowed. Returns new `score` |
| GET | `/resources/:id/comments` | — | `?solutionId=` optional. Threaded (max depth 2), paginated by root comment |
| POST | `/resources/:id/comments` | U | `{ body, parentId?, solutionId? }` |
| DELETE | `/comments/:id` | Own / M | Sets `deletedAt`, body shown as "Bình luận đã bị xóa" |

### 6.5 AI quizzes

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/resources/:id/quizzes` | U | READY quizzes of a DOCUMENT (scope + label + question count) |
| POST | `/resources/:id/quizzes` | U | `{ fileId, pageFrom?, pageTo?, label? }`; no range = whole document. READY → `200` (cache hit). New or still generating → `202` with `status: GENERATING`. `THEORY` and `BOTH` subjects only |
| GET | `/quizzes/:id` | U | Status + questions **without** answers. Frontend polls while `GENERATING` |
| POST | `/quizzes/:id/attempts` | U | `{ answers: (number \| null)[] }`, in question order → `correctCount`, `total`, correct answers, explanations |

### 6.6 Mock exams

For approved EXAM resources. Points are integers in hundredths (`score: 750` = 7.5 out of 10).

| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | `/resources/:id/mock-exams` | U | `{ durationSec }`. Answer key ready → `201` with the attempt, the clock starts. Key still being prepared → `202` with `{ status: GENERATING }`: call again; no clock and no daily attempt used yet. Exam cannot be split → `201` with no questions (timer only, no score) |
| GET | `/mock-exams/:id` | Own | `status`, questions, saved answers, `remainingSec`. After grading: `score`, points and feedback per question, answers with `answerSource` |
| PUT | `/mock-exams/:id/answers` | Own | `{ answers: [{ questionId, selectedIndex?, answerText? }] }`, upsert, while `IN_PROGRESS` and time remains; else `INVALID_STATE` |
| POST | `/mock-exams/:id/submit` | Own | MCQ only → `200`, `GRADED`. With essays → `202`, `GRADING`; poll. The server submits by itself when time runs out |
| POST | `/mock-exams/:id/regrade` | Own | Only when `FAILED`. → `202`. Does not use a daily attempt |

### 6.7 Reports

| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | `/reports` | U | `{ targetType: RESOURCE\|SOLUTION\|COMMENT, targetId, reason, details? }`. One open report per user per item. The item stays visible. Throttled |

### 6.8 Moderation (`/mod`)

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/mod/queue` | M | Pending reviews of resources + solutions. `?riskLevel=&targetType=`. Order: `isTrusted` uploaders first, then oldest. Paginated |
| GET | `/mod/resources/:id` | M | Full detail incl. AI reasons, scan result, review history |
| GET | `/mod/solutions/:id` | M | Same for a solution |
| POST | `/mod/resources/:id/approve` | M | Decides the pending `ModerationReview` + sets `APPROVED` in one transaction. `SCAN_NOT_CLEAN` unless all files are `CLEAN`; `INVALID_STATE` if already decided |
| POST | `/mod/resources/:id/reject` | M | `{ reason }` required, shown to the uploader |
| POST | `/mod/solutions/:id/approve` \| `/reject` | M | Same as resources |
| POST | `/mod/resources/:id/remove`, `/mod/solutions/:id/remove` | M | `{ reason }`. `APPROVED` → `REMOVED`. Files of a removed resource stay blocked |
| POST | `/mod/solutions/:id/regenerate` | M | AI solutions that are `REMOVED` only. → `202`, replaces the same row |
| GET | `/mod/resources/:id/exam-key` | M | Questions with answers and `answerSource` |
| PATCH | `/mod/exam-questions/:id` | M | `{ correctIndex?, modelAnswer? }` → `answerSource = MODERATOR`. Graded attempts keep their score |
| GET | `/mod/reports` | M | `?status=OPEN`. `COPYRIGHT` first, then oldest |
| POST | `/mod/reports/:id/resolve` | M | `{ action: DISMISS\|REMOVE_TARGET\|FIX_ANSWER_KEY, note? }`. `DISMISS` → `DISMISSED`, others → `RESOLVED`. For `FIX_ANSWER_KEY`, correct the questions first |

### 6.9 Admin (`/admin`)

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/admin/users` | A | `?q=&role=&status=` (`q` = email or name). Paginated. The only endpoint that returns other users' email |
| PATCH | `/admin/users/:id` | A | `{ role?, status?, isTrusted? }` |
| POST/PATCH | `/admin/subjects`, `/admin/lecturers` | A | Catalog management (`PATCH` with `/:id`) |
| POST | `/admin/donations` | A | Record a confirmed VietQR/Momo donation |
| POST | `/admin/costs` | A | Record a monthly cost |

### 6.10 Transparency (public)

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/transparency/summary` | — | Totals by month: donations vs costs |
| GET | `/transparency/donations` | — | Paginated; donor name hidden if `isAnonymous` |
| GET | `/transparency/costs` | — | Paginated |

## 7. Upload pipeline

The browser sends files straight to R2, so the API never receives file bodies.

1. **Ask for links:** `POST /uploads`. Check count, declared type and size: resources max 10 files, 50 MB each (PDF, JPEG/PNG/WebP, ZIP, DOCX, PPTX); solution images max 5, 10 MB each (JPEG/PNG/WebP). Return one presigned `PUT` URL per file, valid 15 min, for the private key `staging/{userId}/{uploadId}`.
2. **Send:** the browser `PUT`s each file to its URL. A failed file can be retried alone.
3. **Submit:** `POST /resources` (or the solution endpoints) with the `uploadId`s. Build the staging key from the caller's `userId`, never from client input, so nobody can use another user's upload.
4. **Copy first, then check.** Copy each file to `resources/{resourceId}/{uuid}.{ext}` (or `solutions/{solutionId}/...`; never the original name). Then stream **the copy** to check the real size, the real MIME from magic bytes (`file-type`) and compute `sha256`. The staging file can still be overwritten while its link is valid, so never trust a check made on it.
5. Resources only: look up `dedupeKey` → `DUPLICATE_FILE` or `FILE_BLOCKED`. The same file twice in one submission is also `DUPLICATE_FILE`.
6. Create `Resource(status = PENDING)`, `ResourceFile(scanStatus = PENDING)` and a pending `ModerationReview` in one transaction → `201`. If any step fails, delete the copies.
7. **Background jobs:** virus scan (ClamAV) → OCR/text extract (resources only) → AI risk score, saved on the pending review. `INFECTED` → the system rejects it. If Gemini fails, the item stays in the queue without a score. Trusted users get queue priority, never auto-approval.

R2 setup: CORS allows `PUT` only from the frontend origin; a lifecycle rule deletes `staging/` objects after 1 day.

## 8. Rate limits (`@nestjs/throttler`)

Limit logged-in requests per user, not per IP: a whole campus may share one IP.

| Scope | Limit |
|---|---|
| Default, logged in | 100 req / min per user |
| Default, guest | 600 req / min per IP |
| `/auth/otp/send` | see §5 |
| `/auth/otp/verify` | 100 / 10 min per IP, plus 5 attempts per code |
| `POST /uploads` | 30 / hour per user |
| `POST /resources` | 10 / hour per user |
| `PATCH /solutions/:id` | 10 / day per solution |
| Comments, reports | 20 / 10 min per user |

Daily AI limits per user, counted from the DB in Vietnam time → `AI_DAILY_LIMIT`:

| Kind | New per day | Free |
|---|---|---|
| `QUIZ` | 6 | Opening an existing quiz, `FAILED` quizzes |
| `AI_SOLUTION` | 6 | Viewing an existing one |
| `MOCK_EXAM` (with essay questions) | 3 | MCQ-only exams, regrading |

## 9. Example controller (layering)

```ts
// features/quizzes/quizzes.controller.ts
@Controller()
export class QuizzesController {
  constructor(private readonly quizzes: QuizzesService) {}

  @Post('resources/:id/quizzes')
  async create(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateQuizDto,
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    const quiz = await this.quizzes.getOrGenerate(id, dto, user); // cache lookup, scope rules, limits
    res.status(quiz.status === 'READY' ? 200 : 202);
    return quiz; // interceptor builds the envelope
  }
}
```

The route starts with `/resources`, but it lives in `quizzes`, the feature that owns the data. `resources` must not depend on `quizzes`.

## 10. Examples of the main flows

Ids are shortened. Every response uses the envelope of §2.

### 10.1 Sign in

`POST /auth/otp/verify`

```json
{ "email": "an@example.com", "code": "483920" }
```

`200`, plus `Set-Cookie: stu_rt=...`

```json
{
  "success": true,
  "data": {
    "accessToken": "eyJ...",
    "user": { "id": "0197...", "email": "an@example.com", "displayName": "An", "role": "USER", "isTrusted": false }
  }
}
```

Errors: `OTP_INVALID` (`details.attemptsLeft`), `ACCOUNT_BANNED`, `RATE_LIMITED`.

### 10.2 Upload an exam

`POST /uploads`

```json
{ "purpose": "RESOURCE", "files": [{ "name": "de-triet-2024.pdf", "mimeType": "application/pdf", "sizeBytes": 2400000 }] }
```

`201`

```json
{ "success": true, "data": [{ "uploadId": "a1...", "url": "https://...", "expiresAt": "2026-12-16T07:15:00.000Z" }] }
```

The browser sends the file with `PUT` to `url`, then calls `POST /resources`:

```json
{
  "type": "EXAM",
  "subjectId": "0197...",
  "title": "Đề cuối kỳ Triết học 2024",
  "academicYear": 2024,
  "semester": 1,
  "examTerm": "FINAL",
  "files": [{ "uploadId": "a1...", "originalName": "de-triet-2024.pdf" }]
}
```

`201` with `"status": "PENDING"`.

Errors: `TOO_MANY_FILES`, `FILE_TOO_LARGE`, `INVALID_FILE_TYPE`, `UPLOAD_NOT_FOUND`, `DUPLICATE_FILE`, `FILE_BLOCKED`.

### 10.3 Review an upload

`POST /mod/resources/:id/reject`

```json
{ "reason": "Ảnh trang 2 bị mờ, không đọc được" }
```

`200` with `"status": "REJECTED"`. `POST /mod/resources/:id/approve` has no body and returns `"status": "APPROVED"`.

Errors: `FORBIDDEN` (not a moderator, or own submission), `SCAN_NOT_CLEAN` (approve only), `INVALID_STATE` (already decided).

### 10.4 Create a quiz

`POST /resources/:id/quizzes`

```json
{ "fileId": "0197...", "pageFrom": 20, "pageTo": 45, "label": "Chương 3" }
```

`202` for a new scope, `200` with `"status": "READY"` if it already exists:

```json
{ "success": true, "data": { "id": "0197...", "status": "GENERATING", "pageFrom": 20, "pageTo": 45, "label": "Chương 3" } }
```

Poll `GET /quizzes/:id`. Then `POST /quizzes/:id/attempts`:

```json
{ "answers": [0, 2, null, 1] }
```

`201`

```json
{
  "success": true,
  "data": {
    "correctCount": 2,
    "total": 4,
    "questions": [{ "position": 1, "selectedIndex": 0, "correctIndex": 0, "explanation": "..." }]
  }
}
```

Errors: `INVALID_PAGE_RANGE`, `AI_UNAVAILABLE`, `AI_DAILY_LIMIT`. A generation that fails later is `"status": "FAILED"`, not an HTTP error.

### 10.5 Ask for an AI solution

`POST /resources/:id/solutions/ai` (no body). `202`:

```json
{ "success": true, "data": { "id": "0197...", "source": "AI", "status": "PENDING" } }
```

Poll `GET /solutions/:id` until `APPROVED`; `NOT_FOUND` means the generation failed and can be requested again.

Errors: `AI_UNAVAILABLE` (wrong type, or removed by a moderator), `AI_DAILY_LIMIT`.

### 10.6 Take a mock exam

`POST /resources/:id/mock-exams`

```json
{ "durationSec": 5400 }
```

`202` with `{ "status": "GENERATING" }` while the exam is being prepared, then `201`:

```json
{
  "success": true,
  "data": {
    "id": "0197...",
    "status": "IN_PROGRESS",
    "remainingSec": 5400,
    "questions": [
      { "id": "q1", "position": 1, "type": "MCQ", "question": "...", "options": ["...", "..."], "maxPoints": 50 },
      { "id": "q2", "position": 2, "type": "ESSAY", "question": "...", "options": [], "maxPoints": 200 }
    ]
  }
}
```

`PUT /mock-exams/:id/answers`, repeated during the exam:

```json
{ "answers": [{ "questionId": "q1", "selectedIndex": 1 }, { "questionId": "q2", "answerText": "..." }] }
```

`POST /mock-exams/:id/submit` → `200` or `202`. Result from `GET /mock-exams/:id`:

```json
{
  "success": true,
  "data": {
    "id": "0197...",
    "status": "GRADED",
    "score": 750,
    "answers": [
      { "questionId": "q1", "selectedIndex": 1, "correctIndex": 1, "points": 50, "answerSource": "FILE" },
      { "questionId": "q2", "points": 150, "modelAnswer": "...", "feedback": "Thiếu ví dụ minh họa", "answerSource": "AI" }
    ]
  }
}
```

Errors: `AI_DAILY_LIMIT` (exams with essay questions), `INVALID_STATE` (saving after time is up). Grading that fails is `"status": "FAILED"`; use `/regrade`.
