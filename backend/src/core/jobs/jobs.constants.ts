/** pg-boss keeps its tables here, outside Prisma's `public` schema (DATABASE.md §9). */
export const JOBS_SCHEMA = 'pgboss';
/** Connections pg-boss may open, on top of Prisma's pool. */
export const JOBS_POOL_SIZE = 4;
/** Longest wait for a connection, as in PrismaService: a silent database must not hang the API. */
export const JOBS_CONNECT_TIMEOUT_MS = 5_000;
/** Time running jobs get to finish when the app stops. */
export const STOP_TIMEOUT_MS = 30_000;
/** Wait before trying again when pg-boss could not start (database down). */
export const RESTART_DELAY_MS = 30_000;
/** An active job older than this counts as failed, unless its definition says otherwise. */
export const DEFAULT_EXPIRE_SEC = 15 * 60;
