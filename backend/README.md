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

## File storage (Cloudflare R2)

Optional in development: without the `R2_*` variables the app starts, but uploads answer `STORAGE_ERROR`. Use a separate bucket and token for production.

⚠️ **One bucket per database.** A daily job deletes objects under `resources/` that its own database does not know. Two databases on one bucket would delete each other's files.

In the Cloudflare dashboard, on the **R2 object storage** page:

1. **Create bucket**: location Asia-Pacific (only honoured the first time a bucket name is created). Do not specify a jurisdiction: it changes the endpoint. The development bucket is `stuhub`.
2. Keep it private: no **Public Development URL**, no **Custom Domains**.
3. **Settings → CORS Policy**. The origin must equal `FRONTEND_ORIGIN`:

   ```json
   [
     {
       "AllowedOrigins": ["http://localhost:5173"],
       "AllowedMethods": ["PUT"],
       "AllowedHeaders": ["Content-Type"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```

4. **Settings → Object Lifecycle Rules**: delete objects with the prefix `staging/` after 1 day. ⚠️ Without the prefix, the rule deletes submitted files too.
5. **Account Details → API Tokens → Manage**: a token with **Object Read and Write**, for this bucket only. The secret is shown once.
6. Fill in the four `R2_*` variables in `.env` (all or none).

Then check it:

```bash
npm run r2:check   # writes and deletes small test files in the real bucket
```

It checks signed PUTs, refused types and sizes, copy, read, download links, listing, delete, private access and CORS. It cannot see the lifecycle rule. It is not part of `npm run test`.

## Virus scan (ClamAV)

Set `CLAMAV_HOST` and `CLAMAV_PORT` (3310) to a running `clamd`. Optional in development: without it files stay `PENDING` and nothing can be approved. Required in production.

- Set these in `clamd.conf`:

  ```
  StreamMaxLength 60M
  MaxFileSize 100M
  MaxScanSize 400M
  MaxScanTime 90000
  AlertEncryptedArchive yes
  AlertExceedsMax yes
  ```

  - `StreamMaxLength` must be above the 50 MB file limit; its default differs between versions (25M or 100M).
  - The two `Alert…` options are off by default. Without them a ZIP with a password, or one that goes over the limits, can be reported as clean although nobody looked inside. With them `clamd` answers `Heuristics.… FOUND`, and the submission is rejected.
  - Per the `clamd.conf` sample, `AlertExceedsMax` covers `MaxFileSize`, `MaxScanSize` and `MaxRecursion`. It does not mention `MaxFiles` and `MaxScanTime`, so test those.
  - `MaxScanTime` (ms) stays below the 120 s the API waits for an answer.
  - Leave `AlertEncryptedDoc` off: many normal PDFs are encrypted only to restrict printing. A PDF that needs a password to open must be rejected by the reviewer.
- `clamd` needs about 1.5 GB of RAM and has no login: never open its port to the internet.
- Not tried with a real `clamd` yet. First check: a clean file, a 50 MB file, the EICAR test file, EICAR inside a nested ZIP, a ZIP with a password, and a ZIP over the limits.

Background jobs (`pg-boss`) start with the API and create their own `pgboss` schema in the database.

**Before restoring the database from a backup**, stop the API and copy `resources/` to another place. The daily `clean-orphan-files` job deletes R2 files that are older than 7 days and have no row, so it would delete files newer than the backup, and R2 cannot bring them back.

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
