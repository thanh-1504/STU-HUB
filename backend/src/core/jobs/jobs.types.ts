import type PgBoss from 'pg-boss';
import type { z } from 'zod';

export type QueuePolicy = 'standard' | 'short' | 'singleton' | 'stately';

/** pg-boss passes its options on to `pg.Pool`, but its types leave this one out. */
export type BossOptions = PgBoss.ConstructorOptions & {
  connectionTimeoutMillis: number;
};

/** Public in pg-boss 11.1.2 but missing from its types. */
export interface BossWithDb {
  getDb(): { close(): Promise<void> };
}

/** A job a feature owns: its queue settings, data schema and handler. */
export interface JobDefinition<T extends object = object> {
  name: string;
  /** Checks the stored data before the handler sees it. */
  schema: z.ZodType<T>;
  handle: (data: T) => Promise<void>;
  policy?: QueuePolicy;
  /** Tries after the first failure. */
  retryLimit?: number;
  retryDelaySeconds?: number;
  retryBackoff?: boolean;
  /** An active job older than this counts as failed and is retried. */
  expireInSeconds?: number;
  /** Cron in the given time zone, for scheduled jobs. */
  schedule?: { cron: string; tz: string };
}

export interface SendOptions {
  /** With the `stately` policy: at most one queued job per key. */
  singletonKey?: string;
}
