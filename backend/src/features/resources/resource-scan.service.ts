import { Injectable, Logger } from '@nestjs/common';
import { JobsService } from '../../core/jobs/jobs.service';
import { TransactionService } from '../../core/prisma/transaction.service';
import { SubmissionService } from '../moderation/submission.service';
import { OrphanCleanerService } from '../upload/orphan-cleaner.service';
import { MALWARE_REJECTION_REASON } from '../upload/upload.constants';
import { isStorageError } from '../upload/upload.helpers';
import { UploadService } from '../upload/upload.service';
import {
  PROCESS_RESOURCE_JOB,
  RECOVER_BATCH,
  RESOURCES_PREFIX,
  STUCK_SCAN_AFTER_MS,
} from './resources.constants';
import { isUniqueViolation } from '../../shared/utils/prisma-errors';
import { ResourcesRepository } from './resources.repository';
import { ResourcesService } from './resources.service';

/**
 * The background work on resources. Every step is safe to run twice: results are written
 * only while the file is still PENDING and every state change is conditional.
 */
@Injectable()
export class ResourceScanService {
  private readonly logger = new Logger(ResourceScanService.name);

  constructor(
    private readonly repository: ResourcesRepository,
    private readonly resources: ResourcesService,
    private readonly tx: TransactionService,
    private readonly upload: UploadService,
    private readonly submission: SubmissionService,
    private readonly jobs: JobsService,
    private readonly orphans: OrphanCleanerService,
  ) {}

  /** Scans each PENDING file in turn; an infected file rejects a PENDING resource. */
  async processResource(resourceId: string): Promise<void> {
    if (!this.upload.scannerReady) {
      this.logger.warn(`scan skipped, no ClamAV resourceId=${resourceId}`);
      return;
    }
    const target = await this.repository.findScanTarget(resourceId);
    if (!target) return; // withdrawn
    for (const file of target.files) {
      if (file.scanStatus === 'INFECTED' && file.dedupeKey === null) {
        // An earlier run stopped between the scan result and the block.
        await this.blockAgain(file.id, file.sha256);
      }
      if (file.scanStatus !== 'PENDING') continue;
      let result;
      try {
        // One file at a time, so ClamAV is never flooded.
        result = await this.upload.scanFile(file.r2Key);
      } catch (error) {
        if (
          isStorageError(error) &&
          !(await this.repository.exists(resourceId))
        ) {
          return; // withdrawn while scanning: its objects are gone
        }
        throw error; // pg-boss retries
      }
      if (result.clean) {
        await this.saveResult(resourceId, file.id, 'CLEAN');
        continue;
      }
      await this.saveResult(resourceId, file.id, 'INFECTED');
      this.logger.warn(
        `infected file resourceId=${resourceId} fileId=${file.id} signature=${result.signature}`,
      );
      await this.blockAgain(file.id, file.sha256);
    }
    await this.rejectIfInfected(resourceId);
  }

  /** Queues unfinished scans and rejections again (lost job, ClamAV down). */
  async recoverScans(): Promise<void> {
    if (!this.upload.scannerReady) return;
    const before = new Date(Date.now() - STUCK_SCAN_AFTER_MS);
    const ids = await this.repository.findStuckScans(before, RECOVER_BATCH);
    for (const resourceId of ids) {
      await this.jobs.send(
        PROCESS_RESOURCE_JOB,
        { resourceId },
        { singletonKey: resourceId },
      );
    }
    if (ids.length === RECOVER_BATCH) {
      // The oldest come first: if they always fail, newer ones never get their turn.
      this.logger.error(
        `scan recovery is full count=${ids.length}: find out why these scans keep failing`,
      );
    } else if (ids.length > 0) {
      this.logger.log(`scans queued again count=${ids.length}`);
    }
  }

  /** Deletes R2 objects under resources/ that no file row points to. */
  cleanOrphanFiles(): Promise<void> {
    return this.orphans.clean(RESOURCES_PREFIX, (keys) =>
      this.repository.findKnownKeys(keys),
    );
  }

  /**
   * A new version of the resource too: a moderator who opened it before the file could be
   * opened must load it again before approving. Resource first, then file: no deadlock.
   */
  private async saveResult(
    resourceId: string,
    fileId: string,
    scanStatus: 'CLEAN' | 'INFECTED',
  ) {
    await this.tx.run(async (tx) => {
      if (!(await this.repository.lock(resourceId, tx))) return;
      if (await this.repository.setScanResult(fileId, scanStatus, tx)) {
        await this.repository.touch(resourceId, tx);
      }
    });
  }

  /** An infected file blocks its hash again, even if a rejection had freed it. */
  private async blockAgain(fileId: string, sha256: string) {
    try {
      await this.repository.restoreDedupeKey(fileId, sha256);
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // Another resource holds the same file; its own scan finds the virus too.
      this.logger.warn(`infected file hash already in use fileId=${fileId}`);
    }
  }

  /** The only automatic decision (BUSINESS_RULES §4), in one transaction. */
  private async rejectIfInfected(resourceId: string) {
    const target = await this.repository.findScanTarget(resourceId);
    if (
      !target ||
      target.status !== 'PENDING' ||
      !target.files.some((file) => file.scanStatus === 'INFECTED')
    ) {
      return;
    }
    const rejected = await this.tx.run(async (tx) => {
      // Same order as a moderator's decision (resource, then review): no deadlock.
      if (
        !(await this.resources.markRejected(
          tx,
          resourceId,
          MALWARE_REJECTION_REASON,
        ))
      ) {
        return false;
      }
      const decided = await this.submission.decideResource(tx, {
        resourceId,
        decision: 'REJECTED',
        reviewerId: null,
        reason: MALWARE_REJECTION_REASON,
      });
      if (!decided)
        throw new Error('pending resource without a pending review');
      return true;
    });
    if (rejected) {
      this.logger.warn(
        `resource rejected by the virus scan resourceId=${resourceId}`,
      );
    }
  }
}
