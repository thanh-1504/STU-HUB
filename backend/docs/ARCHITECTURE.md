# Backend Architecture — STU HUB

> How the backend is put together and why. Coding rules: `PROJECT_RULES.md`. Tables: `DATABASE.md`.
> Shared with the frontend: `docs/API_SPEC.md` and `docs/BUSINESS_RULES.md` at the repo root.

## 1. System overview

```mermaid
graph TB
    Browser[React app]
    subgraph API[NestJS API]
        Guard[Auth guard] --> Controller[Controllers] --> Service[Services] --> Repo[Repositories]
        Service --> Queue[Jobs: pg-boss]
        Queue --> Service
    end
    PG[(PostgreSQL 17)]
    R2[(Cloudflare R2)]
    Gemini[Gemini Flash]
    Clam[ClamAV]
    Resend[Resend]

    Browser -->|JSON| Guard
    Browser -->|files, presigned URL| R2
    Repo -->|Prisma| PG
    Queue -.->|job tables| PG
    Service --> R2
    Service --> Gemini
    Service --> Clam
    Service --> Resend
```

One NestJS application, split into feature modules. Two things shape the design:

- **Files never pass through the API.** The browser sends them straight to R2; the API hands out links and checks the result.
- **Slow work runs in background jobs.** Virus scans, OCR and AI calls take seconds to minutes, so requests return `202` and the client polls.

## 2. Folder structure

```
src/
├── main.ts                  # starts the server
├── app.module.ts
├── app.setup.ts             # prefix, CORS, request id, Swagger (dev only); shared with the e2e tests
├── config/                  # env schema (Zod) and typed config; the only place that reads process.env
├── core/                    # what the app needs in order to run; one module per external system
│   ├── prisma/              # PrismaService, TransactionService (this.tx.run)
│   ├── health/              # GET /health
│   ├── storage/             # R2: presigned URLs, copy, stream, delete
│   ├── gemini/              # raw client, used only by features/ai
│   ├── mail/                # Resend
│   ├── antivirus/           # ClamAV over TCP (INSTREAM)
│   ├── jobs/                # pg-boss: start/stop, queues, send, work, schedule
│   ├── realtime/            # Socket.IO settings (path, CORS, limits); gateways live in features
│   └── logger/
├── shared/                  # tools that features pick up; no business rules
│   ├── decorators/          # @CurrentUser(), @Roles(), @Public()
│   ├── guards/              # AppThrottlerGuard (per user, or per IP for guests)
│   ├── errors/              # ErrorCode, AppException
│   ├── filters/             # global exception filter → error envelope
│   ├── interceptors/        # success envelope, request id
│   ├── pipes/               # Zod validation
│   ├── types/               # AuthUser, Express.User
│   └── utils/               # pagination, hashing, Vietnam-day helper
├── generated/prisma/        # Prisma client, not committed
└── features/
prisma/                      # schema.prisma, migrations/, seed.ts
```

**Import direction:** `features` → `shared` and `core`. `core` and `shared` never import from `features`. That is why the global auth guard, which reads `User.status`, lives in `features/auth` and not in `shared`.

## 3. Feature anatomy

Every feature is **flat**, whatever its size. Only `dto/` and `tests/` are subfolders.

```
features/catalog/
├── catalog.module.ts
├── catalog.controller.ts          # public and user routes
├── admin-catalog.controller.ts    # /admin/* routes of this feature
├── catalog.service.ts
├── catalog.repository.ts
├── catalog.selects.ts             # Prisma select/include, imported only by repositories
├── catalog.types.ts               # interfaces and types
├── catalog.constants.ts
├── catalog.helpers.ts             # small functions outside a class
├── dto/
├── tests/
└── CONTEXT.md                     # only if the feature has business logic
```

- Module, controller, service and repository files hold only their main class. Create `selects`, `types`, `constants` and `helpers` files only when there is something to put in them.
- `/admin/*` and `/mod/*` routes live in the feature that owns the data, in their own controller (`admin-*.controller.ts`, `mod-*.controller.ts`).
- Split a service by topic when it stops being easy to read, e.g. `mock-exam.service.ts`, `exam-key.service.ts`, `grading.service.ts`.
- Background work goes in `<topic>.job.ts`: it receives the job and calls a service.

Two folders contain **two modules** each, to avoid circular dependencies (section 5):

| Folder | Low-level module | Top-level module |
|---|---|---|
| `moderation/` | `SubmissionModule` (`submission.*.ts`): creates and decides `ModerationReview` rows | `ModerationModule`: queue, approve, reject, remove |
| `users/` | `UsersModule` (`users.*.ts`): reads and updates the `User` row | `AccountModule` (`account.*.ts`): deletes or bans an account across all features |

## 4. Request flow

```mermaid
sequenceDiagram
    participant C as Client
    participant G as Auth guard
    participant CT as Controller
    participant S as Service
    participant R as Repository
    participant DB as PostgreSQL

    C->>G: request + access token
    G->>G: check JWT; on writes also status and role in DB
    G->>CT: allowed
    CT->>CT: validate input (Zod DTO)
    CT->>S: one service call
    S->>S: business rules, limits
    S->>R: query, optional transaction
    R->>DB: Prisma
    DB-->>S: rows
    S-->>CT: response DTO
    CT-->>C: envelope (interceptor)
    Note over S,C: AppException → error envelope (filter)
```

| Layer | Does | Never does |
|---|---|---|
| Guard | Token, ban, role | Ownership rules |
| Controller | Routing, input DTO, one service call | Business logic, queries |
| Service | Rules, ownership, limits, transactions, enqueue jobs | `prisma.*`, HTTP details |
| Repository | Prisma queries, accepts a transaction client | Decisions, calls to other services |

### Global guards

`AppModule` registers two guards, in this order:

1. `AuthGuard` (`features/auth/auth.guard.ts`): passport-jwt checks the access token unless the route is `@Public()`; writes, `@Roles` routes, `/mod` and `/admin` re-read role and status from the DB; `@Roles` is checked last. Every passport failure becomes `UNAUTHENTICATED`.
2. `AppThrottlerGuard` (`shared/guards`): 100 requests/min per signed-in user, 600/min per guest IP; routes override it with `@Throttle`. Counts live in process memory.

## 5. Dependencies between features

```mermaid
graph LR
    auth --> users
    auth --> catalog
    resources --> catalog
    resources --> upload
    resources --> submission
    resources --> ai
    solutions --> resources
    solutions --> upload
    solutions --> submission
    solutions --> ai
    voting --> resources
    saved --> resources
    notifications --> users
    resources --> notifications
    solutions --> notifications
    comments --> notifications
    voting --> solutions
    comments --> resources
    comments --> solutions
    quizzes --> resources
    quizzes --> ai
    mock-exams --> resources
    mock-exams --> ai
    moderation --> submission
    moderation --> resources
    moderation --> solutions
    reports --> resources
    reports --> solutions
    reports --> comments
    account --> auth
    account --> users
    account --> resources
    account --> solutions
    account --> voting
    account --> comments
```

`auth` also depends on `catalog` (sign-up checks the faculty). `donations` depends on no other feature. All arrows go one way. **If a new arrow would close a loop, split out the shared part** as a low-level module; don't use `forwardRef`.

Example: an upload needs a review row (`resources` → moderation), and an approval changes the resource (moderation → `resources`). `SubmissionModule` holds the review row and knows no other feature, so both can depend on it.

**Communication.** Features call each other's exported services. We don't use in-memory events: they are lost on restart, and a lost virus scan or grading must not happen. Use a job for anything that can wait.

### What `ai` does and does not do

`ai` builds the prompt, calls Gemini and validates the output with Zod. It does not know the database. The feature that owns the result table does the rest:

| Step | Owner |
|---|---|
| 1. Is the result already stored? Return it | calling feature |
| 2. Check the daily limit, claim the row (unique key) | calling feature |
| 3. Prompt, Gemini call, output validation | `ai` |
| 4. Store the result, set the final status | calling feature |

Steps 1 and 2 are mandatory before every call to `ai`; they are what prevents paying twice.

## 6. Background jobs (pg-boss)

| Job | Started by | Work |
|---|---|---|
| Process resource (`process-resource`) | `POST /resources`, recovery | Virus scan (4C) → text per page → risk score (phase 6) |
| Process solution (`process-solution`) | new or edited solution with images to scan, recovery | Scan images (5B) → risk score (phase 6) |
| Generate quiz | `POST /resources/:id/quizzes` | Questions for one scope |
| Generate AI solution | `POST /resources/:id/solutions/ai` | One solution per resource |
| Prepare exam key | first `POST /resources/:id/mock-exams` | Questions and answer key |
| Grade essays | mock exam submit, regrade | One Gemini call per attempt |
| Close expired exams | schedule, every minute | Submit attempts whose time is over |
| Recover stuck work (`recover-resource-scans`, `recover-solution-scans`) | schedule, every 10 minutes | Queue again rows left unfinished (files or images older than 15 min that are `PENDING`, or `INFECTED` in an item still `PENDING`) |
| Clean orphan files (`clean-orphan-files`, `clean-orphan-solution-images`) | schedule, daily 03:00 and 03:30 Vietnam time | Delete R2 objects under `resources/` and `solutions/` older than 7 days with no row |
| Clean notifications (`clean-notifications`) | schedule, daily 04:00 Vietnam time | Delete notifications whose latest event is over 90 days old |
| Clean up | schedule, daily | Old OTP codes and expired refresh tokens (later; touches auth) |

- Enqueue **after** the transaction commits. If the server dies in between, "Recover stuck work" picks the row up.
- A job receives ids only and reads the current state. It must be safe to run twice.
- Never keep a transaction open during a network call.
- Job handlers live in the owner feature as `<topic>.job.ts`; they register with `JobsService` (`core/jobs`) at start-up. The worker runs in the API process for now. `pg-boss` keeps its tables in its own `pgboss` schema (`DATABASE.md` §9).
- A failed enqueue after commit is only logged: the recovery schedule picks the row up.

### After a commit, without a job

`TransactionService.afterCommit(tx, callback)` runs a callback once the transaction has committed, never after a rollback. Only for what may get lost, like the live signal of `notifications`. Work that must happen is a job.

### Example: upload to approval

```
POST /uploads            → presigned URLs
PUT  (browser → R2)      → staging/{userId}/{uploadId}
POST /resources          → ResourcesService:
    1. upload: copy to final key, check size and real type, compute sha256 on the copy
    2. check dedupeKey
    3. transaction: Resource + ResourceFile + SubmissionService.createPending
    4. enqueue "process resource"
job                      → scan → text per page → ai.scoreRisk → save on the review
POST /mod/resources/:id/approve → ModerationService, one transaction:
    files all CLEAN, not edited since it was read → set status APPROVED → decide the review
```

## 7. Configuration

`config/` validates all variables with Zod at startup; the app refuses to start if one is missing. `.env.example` lists them without values. `.env` is never committed.

| Group | Variables |
|---|---|
| App | `NODE_ENV`, `PORT`, `FRONTEND_ORIGIN`, `TRUST_PROXY` |
| Database | `DATABASE_URL` |
| Auth | `JWT_ACCESS_SECRET`, `OTP_HASH_SECRET` |
| R2 | `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` |
| Gemini | `GEMINI_API_KEY`, `GEMINI_MODEL` |
| Mail | `RESEND_API_KEY`, `MAIL_FROM` (both required in production; without the key, development prints emails in the terminal) |
| Antivirus | `CLAMAV_HOST`, `CLAMAV_PORT` |
| Seed (read by `prisma/seed.ts`) | `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` (required with the email) |
| E2e tests (read by `test/setup-env.ts`) | `TEST_DATABASE_URL` |

- Add a group only when its feature is built, so local setup stays small.
- `TRUST_PROXY` must match the real proxy setup. Otherwise every user appears to have the proxy's IP and the per-IP limits block everyone.
- Values marked **(default)** in `docs/BUSINESS_RULES.md` are constants in one file per feature, not environment variables.
