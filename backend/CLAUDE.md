# Backend — NestJS 11 + Prisma 7

Read before adding or restructuring code:
- `backend/docs/ARCHITECTURE.md` – folders, modules, allowed dependencies, jobs
- `backend/docs/PROJECT_RULES.md` – naming, table ownership, code patterns, tests
- `backend/docs/DATABASE.md` – schema, transactions, migrations
- `docs/API_SPEC.md`, `docs/BUSINESS_RULES.md` – contract and product rules, shared with the frontend

## In short
- `src/` = `config`, `core` (external systems), `shared` (tools), `features` (flat folders). `core` and `shared` never import `features`.
- Controller → Service → Repository. Only the owner feature writes to a table.
- `*.repository.ts`, `*.service.ts`, `*.controller.ts`, `*.module.ts` hold only their main class and its imports.
- Next to them in the feature: Prisma select/include → `<feature>.selects.ts`, types → `<feature>.types.ts`, constants → `<feature>.constants.ts`, helper functions → `<feature>.helpers.ts`.
- Only what several features use goes to `src/core` or `src/shared`; no shared config folder.
- Input, AI output and env are validated with Zod. Errors are `AppException(ErrorCode.X)`.
- `ai` only calls Gemini and validates the output. The calling feature checks the stored result and the daily limit **before**, and stores the result after.

## Easy to get wrong
- **No network call inside a `$transaction`** (Gemini, R2, mail, virus scan). Enqueue jobs and delete R2 objects after commit.
- **Check-then-insert is not safe alone.** Keep the unique constraint and handle `P2002` in the service when it means something specific.
- **State changes use a conditional update** (`WHERE status = ...`) and check the affected row count.
- **Cached counters** (`score`, `ratingAvg`, `ratingCount`) change in the same transaction as their vote or rating.
- **Stream R2 objects** when hashing or scanning; never load a whole file into memory.
- **Jobs can run twice.** Make them safe to repeat.
- **Daily limits** use a calendar day in `Asia/Ho_Chi_Minh`, not UTC.
- `BigInt` (`sizeBytes`) does not serialize to JSON: convert it to a number in the DTO.
- Map to a response DTO; a raw Prisma object can leak fields on the never-return list.
- Never log OTP codes, tokens, passwords, emails, presigned URLs or file content. **One documented exception:** in development without `RESEND_API_KEY`, `core/mail` prints each email (OTP code included) in the terminal instead of sending it. `env.ts` makes the key required in production.
- **Every route needs a signed-in user** (global `AuthGuard`) unless it has `@Public()`. Staff routes use `@Roles('MODERATOR', 'ADMIN')` and live under `/mod` or `/admin`; the guard re-reads role and status from the DB on writes, role routes and those paths.
- **A wrong OTP attempt is saved outside the transaction** (`OtpService.check`), otherwise a later failure would roll the count back. Use the same pattern for any counter that must survive an error.

## Tooling
- Read env variables through `ConfigService<Env, true>`; add new ones to `src/config/env.ts` and `.env.example`.
- HTTP setup belongs in `src/app.setup.ts`, which `main.ts` and the e2e tests share.
- Keep NestJS on 11, Prisma on 7 and TypeScript on 5. Never run `npm audit fix --force`: it jumps major versions.
- E2e tests write only to `TEST_DATABASE_URL` (name ends in `_test`). Leave no data behind: roll back (`database.e2e-spec.ts`), or, for tests that go through HTTP, use fresh emails and delete exactly those rows in `afterAll` (`auth.e2e-spec.ts`).

## Approved libraries
Ask before adding anything else: `zod`, `nestjs-zod`, `@nestjs/config`, `@nestjs/swagger`, `dotenv` (only outside `src/`: Prisma config and e2e setup), `pg-boss` (jobs, no Redis), `resend` (only in `core/mail`), `bcryptjs` (passwords, only in `features/auth` and the seed), `@nestjs/passport` + `passport` + `passport-jwt` (access token check in the guard), `@nestjs/jwt`, `@nestjs/throttler`, `cookie-parser`, `disposable-email-domains-js`, `@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner` (only in `core/storage`), `file-type` + `strtok3` (only in `features/upload`; `strtok3` tells `file-type` the file size).
- `file-type` and `strtok3` are ESM-only: load them with `await import(...)`, never a static import. Plain Jest cannot load them, so detection is tested in the e2e tests (`--experimental-vm-modules`).
- Keep `pg-boss` on 11 (CommonJS, `import PgBoss from 'pg-boss'`, only in `core/jobs`): version 12 is ESM-only. Its tables live in the `pgboss` schema, outside Prisma migrations.
- `@nestjs/websockets` + `@nestjs/platform-socket.io` + `socket.io` (settings in `core/realtime`, gateway in `features/notifications`), `socket.io-client` (e2e tests only). Keep the two Nest packages on the version of `@nestjs/core`.
- The global `AuthGuard` and the rate limits do not see sockets: a gateway checks the token itself (`socket-auth.service.ts`).
- ClamAV is spoken to over TCP with Node's `net` (`core/antivirus`), no package.
- Keep `@nestjs/passport` on 11 and `@nestjs/jwt` on 11: version 12 of passport is ESM-only, which Jest and the CommonJS build cannot load cleanly.
