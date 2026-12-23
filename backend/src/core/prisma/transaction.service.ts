import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from './prisma.service';
import type { Tx } from './prisma.types';

/**
 * Lets a service combine several repositories in one transaction.
 * Never make a network call (Gemini, R2, mail) inside `work`.
 */
@Injectable()
export class TransactionService {
  private readonly logger = new Logger(TransactionService.name);
  /** What to do after the commit of each running transaction. */
  private readonly followUps = new WeakMap<Tx, (() => void)[]>();

  constructor(private readonly prisma: PrismaService) {}

  async run<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    const callbacks: (() => void)[] = [];
    const result = await this.prisma.$transaction((tx) => {
      this.followUps.set(tx, callbacks);
      return work(tx);
    });
    for (const callback of callbacks) {
      try {
        callback();
      } catch (error) {
        // The data is saved: a failure here must not look like a failed request.
        this.logger.error(
          'after-commit callback failed',
          error instanceof Error ? error.stack : undefined,
        );
      }
    }
    return result;
  }

  /**
   * Runs `callback` once the transaction has committed, never after a rollback. Only for
   * what may get lost (a live signal); work that must happen is a job.
   */
  afterCommit(tx: Tx, callback: () => void): void {
    const callbacks = this.followUps.get(tx);
    if (!callbacks) throw new Error('not a transaction of TransactionService');
    callbacks.push(callback);
  }
}
