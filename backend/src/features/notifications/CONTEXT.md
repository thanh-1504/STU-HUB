# notifications — context

In-app notifications and the live signal that they changed. Who is told what: `docs/BUSINESS_RULES.md` §9. Contract: `docs/API_SPEC.md` §6.12. Table: `backend/docs/DATABASE.md` §3.3.

## Writing

- **Low-level module.** `resources`, `solutions` and `comments` call it; it knows none of them.
- **In the transaction of the event.** A decision that rolls back tells nobody, a saved one is never forgotten. The price: an error here fails the whole action.
- **Decisions** are announced in `markApproved`, `markRejected` and `markRemoved` of `ResourcesService` and `SolutionsService`, because moderators and reports both pass there. The scan of solutions rejects through the repository and calls `SolutionNotifierService` itself. A new way to approve, reject or remove must go through one of these.
- **Groups:** unread comments in one place, or replies to one comment, are one row, thanks to the partial unique index and `ON CONFLICT`. Call `notifyComment` last in the transaction: the shared row stays locked until the commit.
- `NEW_SOLUTION` is told once per solution, checked by looking for the earlier row (gone after 90 days).

## Reading

- `NEW_*` types are filtered by the status of the resource and the solution, in the list and in the count. Decisions on one's own item are always shown.
- `read-all` takes the time of the newest item on the screen, so one that arrived in between stays unread. That is why rows use the database's `clock_timestamp()`, not `now()` (the start of the transaction) or the clock of Node.js.
- `occurredAt` is not an `@updatedAt` column: reading must not move a notification.

## The live signal

- `NotificationsGateway` sends `notifications:changed` without content to the room `user:<id>`, **after the commit** (`TransactionService.afterCommit`). The client then reads the API, so permissions are checked in one place and a lost signal does no harm.
- The global `AuthGuard` does not see sockets. `SocketAuthService` checks the access token with its own `JwtModule` (same secret and algorithm as `auth`) and reads the account from the database, before the connection is accepted. Never accept a token from the address: it would end up in logs.
- A connection ends with its access token (15 min). A banned user may stay connected until then, but only learns that something changed.
- One sign-in at a time per connection; a second one in parallel closes it. Otherwise a flood of Socket.IO `CONNECT` packets would use up the database connections.
- At most 20 connections per user. New connections are not rate limited per IP: do that in the proxy (phase 7), which must also pass WebSocket upgrades on `/api/v1/socket.io`.
- One process only: a second one would need a Socket.IO adapter that connects them (Redis or PostgreSQL).
- There are no message handlers. Adding one needs its own validation and rate limit.
