# users — context

Owns `User`. Contract: `docs/API_SPEC.md` §6.1 (`/me`) and §6.9 (`/admin/users`). Rules: `docs/BUSINESS_RULES.md` §1.

## Two modules

- **`UsersModule`** (`users.*.ts`): the caller's own profile, and what `auth` needs. Knows no other feature.
- **`AccountModule`** (`account.*.ts`, `admin-users.controller.ts`): what admins do to accounts. It imports `auth` to revoke sessions, so it cannot live in `UsersModule`. Account deletion (phase 7) comes here too.

## Rules of `/admin/users`

- **Nobody changes their own account here.** With the lock below, at least one active admin always remains.
- **Lock both accounts, in id order, then check that the caller is still an active admin.** The guard's check is too early when two admins demote each other at once.
- **A ban and the revoked sessions are one transaction.** Writes, `/mod` and `/admin` refuse a banned user at once; other reads work until the access token expires (15 min).
- **Unbanning revokes too:** a sign-in or refresh running at the moment of the ban can still save a token after it.
- A ban keeps role, trusted flag and content. Unbanning gives back what was there; old sessions stay revoked.
- An unverified account can be banned but not promoted or trusted (`INVALID_STATE`).
- The log holds who changed whom, ids only. The database stores neither the reason nor the admin of a ban.
- `GET /admin/users` is the only response with other people's email.
- Locked out: `npx prisma db seed` makes the `SEED_ADMIN_EMAIL` account an active admin again.
