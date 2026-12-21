# STU HUB API

NestJS 11 + Prisma 7 + PostgreSQL 17. Structure: `docs/ARCHITECTURE.md`. Coding rules: `docs/PROJECT_RULES.md`.

## First setup

Needs Node 22.12+ and PostgreSQL 17.

1. Create the databases, signed in as `postgres`:

   ```sql
   CREATE ROLE stuhub LOGIN CREATEDB PASSWORD 'your-password';
   CREATE DATABASE stuhub_dev  OWNER stuhub;
   CREATE DATABASE stuhub_test OWNER stuhub;
   ```

   `CREATEDB` is for the temporary database `prisma migrate dev` uses.

2. Copy `.env.example` to `.env` and fill it in. Generate `JWT_ACCESS_SECRET` and `OTP_HASH_SECRET` with the command written above them (run it twice: they must differ). Leave `RESEND_API_KEY` empty to read codes in the terminal. Set `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` to get an admin account.
3. Install, create the tables, add the first data:

   ```bash
   npm install               # also generates the Prisma client
   npx prisma migrate dev
   npx prisma db seed        # safe to run again
   npm run start:dev
   ```

After pulling a new migration: `npx prisma migrate dev`, then `npx prisma db seed` (it also resets the admin password to `SEED_ADMIN_PASSWORD`).

Check: http://localhost:3000/api/v1/health. API docs (development only): http://localhost:3000/api/docs.

## Tests

```bash
npm run test       # unit, no database
npm run test:e2e   # uses TEST_DATABASE_URL
```

Before the first e2e run, and after each new migration, update the test database. In PowerShell:

```powershell
$env:DATABASE_URL = 'postgresql://stuhub:your-password@localhost:5432/stuhub_test'
npx prisma migrate deploy
Remove-Item Env:DATABASE_URL
```
