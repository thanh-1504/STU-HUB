# auth — context

Sign-up, email verification, sign-in, forgotten password, sessions and the global guard.
Product rules: `docs/BUSINESS_RULES.md` §2. Contract: `docs/API_SPEC.md` §5, §6.1, §8.

## Files

| File | Job |
|---|---|
| `auth.controller.ts` | The 9 `/auth/*` routes; sets and clears the `stu_rt` cookie (`refresh-cookie.ts`) |
| `auth.service.ts` | The flows below; the only place that combines users, codes and tokens |
| `otp.service.ts`, `otp.repository.ts` | Issue (with send limits), check, consume codes. Owns `OtpCode` |
| `token.service.ts`, `refresh-token.repository.ts` | Access JWT; refresh rotation, reuse detection, 10 s grace, revoke. Owns `RefreshToken` |
| `hashing.service.ts` | bcrypt (cost 12) for passwords; HMAC-SHA256 with `OTP_HASH_SECRET` for codes and refresh tokens |
| `login-attempts.service.ts` | Wrong passwords per email, in process memory |
| `jwt.strategy.ts`, `auth.guard.ts` | Global guard: `@Public`, token, DB re-check, `@Roles` |
| `disposable-email.ts`, `otp-mail.ts` | Blocklist, email text |
| `auth.constants.ts`, `auth.types.ts`, `auth.helpers.ts` | Every limit, duration and answer message; types; small functions (client info, session response, `RATE_LIMITED` error) |

`User` belongs to `users`: this feature changes it only through `UsersService`, passing its transaction. `TokenService` is exported for `AccountModule`, which revokes all sessions in the transaction of a ban.

## Flows

- **Register:** disposable check → faculty must exist and not be `CHUNG` → hash the password → transaction { lock email; verified account → `EMAIL_TAKEN`; no account → create the unverified account; unverified account whose `VERIFY_EMAIL` code is still valid → change nothing, send nothing, return `alreadySent: true` (the client offers "Gửi lại mã"); unverified account whose code expired → replace its details (conditional on `emailVerifiedAt IS NULL`); issue a `VERIFY_EMAIL` code } → mail after commit.
- **Verify email:** account must exist and be unverified → `check` code (takes an attempt first) → transaction { lock email; consume code; set `emailVerifiedAt`, fail if it was already set; new refresh family } → signed in.
- **Login:** count the attempt first (`LoginAttemptsService.reserve`), blocked email → `RATE_LIMITED`; right password clears the count; unknown email or wrong password → `INVALID_CREDENTIALS` (bcrypt runs for unknown emails too, for equal timing); banned → `ACCOUNT_BANNED`; unverified → send a code (or say one went out under 60 s ago) → `EMAIL_NOT_VERIFIED`; else new refresh family.
- **Forgot:** unknown → same `200`, nothing sent; unverified → `EMAIL_NOT_VERIFIED`, nothing sent; banned → same `200`, nothing sent; else `RESET_PASSWORD` code.
- **Reset:** check code → hash → transaction { consume; set hash; revoke all refresh tokens }. Does not sign in.
- **Refresh:** rotate (see below) → user missing or banned → revoke the family, fail → new access token with the role from the DB.

## Easy to get wrong

- **Locks.** Every transaction that issues a code, and the one that verifies an email, first takes `pg_advisory_xact_lock` on `account:<email>`, so parallel requests cannot both pass the send limits, both create the account, or change it while it is being verified. Refreshes lock `refresh:<familyId>`.
- **Attempts are taken before the compare.** `OtpService.check` runs outside the transaction (so a count survives a later failure) and first takes an attempt with one `UPDATE ... WHERE attempts < 5 RETURNING code_hash`; only then compares. Parallel requests therefore test at most 5 codes. The right code costs an attempt too, so `consume` accepts `attempts <= 5`; it is conditional, so two correct submissions use the code once.
- **Wrong passwords are counted before bcrypt.** `LoginAttemptsService.reserve` is synchronous: it checks and counts in one step, so requests still waiting for bcrypt cannot pass the limit of 10.
- **Reuse before expiry.** `rotate` checks "already revoked" before "expired": a stolen token replayed after it expired still revokes its family.
- **Reuse revocation must commit.** `TokenService.rotate` returns an outcome from the transaction and throws only after it, otherwise the family revocation would roll back.
- **Grace period.** A token revoked less than 10 s ago is accepted only while its family still has an active token (so never after logout). Each success revokes the whole family and creates one new token, so one token stays active.
- **Mail after commit.** A send failure is logged without the address; the user presses "Gửi lại mã".
- **Logs** carry user ids and outcomes only: never emails, codes, tokens or passwords.
- **Limits** are constants in `auth.constants.ts`. Code-sending counts come from `otp_codes` rows (survive restarts); wrong-password and request counts are in memory (reset on restart; move to Redis or a table before running more than one process).
- **Cooldown is per email, all purposes together:** asking for a reset code within 60 s of a verification code is `RATE_LIMITED`.

## Accepted risk

Verification needs only email and code, so someone can sign up first with another person's email. A sign-up for that email within the 10 minutes of the code changes nothing ("Mã đã được gửi"), so the real owner who presses "Gửi lại mã" and enters the code gets an account with the stranger's password, and takes it back with "Quên mật khẩu". Decided by the developer on 2026-12-17, confirmed on 2026-12-20. A sign-up can no longer overwrite the password of a pending account while its code is valid (fixed 2026-12-20).

## Not done yet

Old codes and expired tokens are not cleaned up (phase 4 job). No Google sign-in, no email/faculty/password change while signed in, no account deletion.
