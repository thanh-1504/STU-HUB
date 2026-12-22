import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import PgBoss from 'pg-boss';
import type { Env } from '../../config/env';
import {
  DEFAULT_EXPIRE_SEC,
  JOBS_CONNECT_TIMEOUT_MS,
  JOBS_POOL_SIZE,
  JOBS_SCHEMA,
  RESTART_DELAY_MS,
  STOP_TIMEOUT_MS,
} from './jobs.constants';
import type {
  BossOptions,
  BossWithDb,
  JobDefinition,
  SendOptions,
} from './jobs.types';

/**
 * Wraps pg-boss. Features register their jobs while the modules start (`onModuleInit`);
 * pg-boss starts after that and runs the workers inside the API process.
 * Not started in tests: e2e tests replace this service with a fake.
 */
@Injectable()
export class JobsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(JobsService.name);
  private readonly definitions = new Map<string, JobDefinition>();
  private boss: PgBoss | undefined;
  private starting: Promise<void> | undefined;
  private retryTimer: NodeJS.Timeout | undefined;
  private stopping = false;

  constructor(private readonly config: ConfigService<Env, true>) {}

  register<T extends object>(definition: JobDefinition<T>): void {
    if (this.definitions.has(definition.name)) {
      throw new Error(`job ${definition.name} registered twice`);
    }
    this.definitions.set(
      definition.name,
      definition as unknown as JobDefinition,
    );
  }

  /** Queues a job. Call it after the transaction commits; the data holds ids only. */
  async send(name: string, data: object, options: SendOptions = {}) {
    if (!this.boss) throw new Error('jobs are not running');
    if (!this.definitions.has(name)) throw new Error(`unknown job ${name}`);
    await this.boss.send(name, data, options);
  }

  async onApplicationBootstrap(): Promise<void> {
    if (this.config.get('NODE_ENV', { infer: true }) === 'test') return;
    await this.start();
  }

  /**
   * Runs before PrismaService disconnects, because Nest destroys modules in reverse order of
   * AppModule's imports: running jobs can still write their results.
   */
  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    clearTimeout(this.retryTimer);
    await this.starting;
    const boss = this.boss;
    this.boss = undefined;
    await boss?.stop({ graceful: true, timeout: STOP_TIMEOUT_MS });
  }

  /** The API also works without jobs, so a database that is down only delays them. */
  private start(): Promise<void> {
    this.starting = this.tryStart().catch((error: unknown) => {
      this.logger.error(`jobs did not start: ${describe(error)}`);
      if (this.stopping) return;
      this.retryTimer = setTimeout(() => void this.start(), RESTART_DELAY_MS);
    });
    return this.starting;
  }

  private async tryStart(): Promise<void> {
    const options: BossOptions = {
      connectionString: this.config.get('DATABASE_URL', { infer: true }),
      schema: JOBS_SCHEMA,
      max: JOBS_POOL_SIZE,
      application_name: 'stuhub-jobs',
      connectionTimeoutMillis: JOBS_CONNECT_TIMEOUT_MS,
    };
    const boss = new PgBoss(options);
    boss.on('error', (error) =>
      this.logger.error(`pg-boss ${describe(error)}`),
    );
    try {
      await boss.start();
      for (const definition of this.definitions.values()) {
        await this.prepareQueue(boss, definition);
      }
      // Workers fetch jobs at once and a job may send another, so `send` must work first.
      this.boss = boss;
      for (const definition of this.definitions.values()) {
        await this.startWorker(boss, definition);
      }
    } catch (error) {
      this.boss = undefined;
      await this.discard(boss);
      throw error;
    }
    this.logger.log(`jobs started: ${[...this.definitions.keys()].join(', ')}`);
  }

  /**
   * `stop` does nothing when `start` itself failed, so the pool is closed here too: every
   * retry would leave one open. pg-boss may keep a timer or two; without a pool they do
   * nothing, and their errors are ignored.
   */
  private async discard(boss: PgBoss) {
    boss.removeAllListeners('error');
    boss.on('error', () => undefined);
    await boss.stop({ graceful: false }).catch(() => undefined);
    await (boss as unknown as BossWithDb)
      .getDb()
      .close()
      .catch(() => undefined);
  }

  private async prepareQueue(boss: PgBoss, definition: JobDefinition) {
    const { name } = definition;
    const settings = {
      retryLimit: definition.retryLimit ?? 0,
      // pg-boss refuses undefined values, so every default is spelled out.
      retryDelay: definition.retryDelaySeconds ?? 0,
      retryBackoff: definition.retryBackoff ?? false,
      expireInSeconds: definition.expireInSeconds ?? DEFAULT_EXPIRE_SEC,
    };
    // createQueue keeps an existing queue as it is; updateQueue brings its settings in step.
    // The policy of an existing queue never changes: a new policy needs a new queue name.
    await boss.createQueue(name, {
      policy: definition.policy ?? 'standard',
      ...settings,
    });
    await boss.updateQueue(name, settings);
    if (definition.schedule) {
      await boss.schedule(
        name,
        definition.schedule.cron,
        {},
        {
          tz: definition.schedule.tz,
        },
      );
    }
  }

  private async startWorker(boss: PgBoss, definition: JobDefinition) {
    await boss.work<object>(definition.name, async (jobs) => {
      for (const job of jobs) await this.runOne(definition, job.id, job.data);
    });
  }

  private async runOne(definition: JobDefinition, id: string, data: unknown) {
    const parsed = definition.schema.safeParse(data);
    if (!parsed.success) {
      // Retrying cannot fix bad data: log it and let the job complete.
      this.logger.error(`job ${definition.name} id=${id} has invalid data`);
      return;
    }
    try {
      await definition.handle(parsed.data);
    } catch (error) {
      this.logger.warn(
        `job ${definition.name} id=${id} failed ${describe(error)}`,
      );
      throw error;
    }
  }
}

/** Our own and pg's messages hold no user content; details like SQL values are left out. */
function describe(error: unknown): string {
  if (!(error instanceof Error)) return `error=${typeof error}`;
  return `error=${error.name} ${error.message.split('\n')[0].slice(0, 200)}`;
}
