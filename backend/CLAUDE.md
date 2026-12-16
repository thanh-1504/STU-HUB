# Backend — NestJS 11 + Prisma 7

Read before adding or restructuring code:
- `backend/docs/ARCHITECTURE.md` – folders, modules, allowed dependencies, jobs
- `backend/docs/PROJECT_RULES.md` – naming, table ownership, code patterns, tests
- `backend/docs/DATABASE.md` – schema, transactions, migrations
- `docs/API_SPEC.md`, `docs/BUSINESS_RULES.md` – contract and product rules, shared with the frontend

## In short
- `src/` = `config`, `core` (external systems), `shared` (tools), `features` (flat folders). `core` and `shared` never import `features`.
- Controller → Service → Repository. Only the owner feature writes to a table.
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
- Never log OTP codes, tokens, presigned URLs or file content.

## Approved libraries
Ask before adding anything else: `zod`, `nestjs-zod`, `pg-boss` (jobs, no Redis), `resend` (only in `core/mail`).
