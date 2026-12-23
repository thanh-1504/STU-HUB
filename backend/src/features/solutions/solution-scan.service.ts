import { Injectable, Logger } from '@nestjs/common';
import { JobsService } from '../../core/jobs/jobs.service';
import { TransactionService } from '../../core/prisma/transaction.service';
import { SubmissionService } from '../moderation/submission.service';
import { OrphanCleanerService } from '../upload/orphan-cleaner.service';
import { MALWARE_REJECTION_REASON } from '../upload/upload.constants';
import { isStorageError } from '../upload/upload.helpers';
import { UploadService } from '../upload/upload.service';
import { SolutionNotifierService } from './solution-notifier.service';
import { SolutionImagesRepository } from './solution-images.repository';
import {
  PROCESS_SOLUTION_JOB,
  RECOVER_BATCH,
  SOLUTIONS_PREFIX,
  STUCK_SCAN_AFTER_MS,
} from './solutions.constants';
import { SolutionsRepository } from './solutions.repository';

/**
 * The background work on solution images, like ResourceScanService for files. Every step is
 * safe to run twice. Unlike a resource, a solution can be edited while its scan runs.
 */
@Injectable()
export class SolutionScanService {
  private readonly logger = new Logger(SolutionScanService.name);

  constructor(
    private readonly solutions: SolutionsRepository,
    private readonly images: SolutionImagesRepository,
    private readonly tx: TransactionService,
    private readonly upload: UploadService,
    private readonly orphans: OrphanCleanerService,
    private readonly submission: SubmissionService,
    private readonly jobs: JobsService,
    private readonly notifier: SolutionNotifierService,
  ) {}

  /** After commit. A failure only logs: the recovery job queues it again later. */
  async queue(solutionId: string): Promise<void> {
    try {
      await this.send(solutionId);
    } catch (error) {
      const name = error instanceof Error ? error.name : typeof error;
      this.logger.warn(
        `could not queue the scan solutionId=${solutionId} error=${name}`,
      );
    }
  }

  /** Scans each PENDING image in turn; an infected image rejects a PENDING solution. */
  async processSolution(solutionId: string): Promise<void> {
    if (!this.upload.scannerReady) {
      this.logger.warn(`scan skipped, no ClamAV solutionId=${solutionId}`);
      return;
    }
    const target = await this.images.findScanTarget(solutionId);
    if (!target) return; // deleted
    for (const image of target.images) {
      if (image.scanStatus !== 'PENDING') continue;
      let result;
      try {
        // One image at a time, so ClamAV is never flooded.
        result = await this.upload.scanFile(image.r2Key);
      } catch (error) {
        // Taken out by an edit, or deleted with the solution, while scanning.
        if (isStorageError(error) && !(await this.images.exists(image.id))) {
          continue;
        }
        throw error; // pg-boss retries
      }
      await this.saveResult(
        solutionId,
        image.id,
        result.clean ? 'CLEAN' : 'INFECTED',
      );
      if (!result.clean) {
        this.logger.warn(
          `infected image solutionId=${solutionId} imageId=${image.id} signature=${result.signature}`,
        );
      }
    }
    await this.rejectIfInfected(solutionId);
  }

  /** Queues unfinished scans and rejections again (lost job, ClamAV down). */
  async recoverScans(): Promise<void> {
    if (!this.upload.scannerReady) return;
    const before = new Date(Date.now() - STUCK_SCAN_AFTER_MS);
    const ids = await this.images.findStuckScans(before, RECOVER_BATCH);
    for (const solutionId of ids) await this.send(solutionId);
    if (ids.length === RECOVER_BATCH) {
      // The oldest come first: if they always fail, newer ones never get their turn.
      this.logger.error(
        `solution scan recovery is full count=${ids.length}: find out why these scans keep failing`,
      );
    } else if (ids.length > 0) {
      this.logger.log(`solution scans queued again count=${ids.length}`);
    }
  }

  /** Deletes R2 objects under solutions/ that no image row points to. */
  cleanOrphanImages(): Promise<void> {
    return this.orphans.clean(SOLUTIONS_PREFIX, (keys) =>
      this.images.findKnownKeys(keys),
    );
  }

  private send(solutionId: string) {
    return this.jobs.send(
      PROCESS_SOLUTION_JOB,
      { solutionId },
      { singletonKey: solutionId },
    );
  }

  /**
   * A new version of the solution too: a moderator who opened it before the image had a
   * link must load it again before approving. Solution first, then image, as in an edit.
   */
  private async saveResult(
    solutionId: string,
    imageId: string,
    scanStatus: 'CLEAN' | 'INFECTED',
  ) {
    await this.tx.run(async (tx) => {
      if (!(await this.solutions.lock(solutionId, tx))) return;
      if (await this.images.setScanResult(imageId, scanStatus, tx)) {
        await this.solutions.touch(solutionId, tx);
      }
    });
  }

  /** The only automatic decision (BUSINESS_RULES §4), in one transaction. */
  private async rejectIfInfected(solutionId: string) {
    const rejected = await this.tx.run(async (tx) => {
      // Locked first, then read: an edit may just have replaced the infected image.
      // Same order as every decision (solution, then review): no deadlock.
      if (!(await this.solutions.lock(solutionId, tx))) return false;
      const target = await this.images.findScanTarget(solutionId, tx);
      if (!target?.images.some((image) => image.scanStatus === 'INFECTED')) {
        return false;
      }
      if (!(await this.solutions.markRejected(solutionId, tx))) return false;
      const decided = await this.submission.decideSolution(tx, {
        solutionId,
        decision: 'REJECTED',
        reviewerId: null,
        reason: MALWARE_REJECTION_REASON,
      });
      if (!decided) {
        throw new Error('pending solution without a pending review');
      }
      await this.notifier.rejected(tx, solutionId, MALWARE_REJECTION_REASON);
      return true;
    });
    if (rejected) {
      this.logger.warn(
        `solution rejected by the virus scan solutionId=${solutionId}`,
      );
    }
  }
}
