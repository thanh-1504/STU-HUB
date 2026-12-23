import { Injectable, Logger } from '@nestjs/common';
import type { Tx } from '../../core/prisma/prisma.types';
import { TransactionService } from '../../core/prisma/transaction.service';
import type { ScanStatus } from '../../generated/prisma/enums';
import { AppException } from '../../shared/errors/app.exception';
import { ErrorCode } from '../../shared/errors/error-code';
import type { AuthUser } from '../../shared/types/auth-user';
import { Paginated } from '../../shared/utils/pagination';
import { uuidV7 } from '../../shared/utils/uuid-v7';
import { SubmissionService } from '../moderation/submission.service';
import { PublicResourcesService } from '../resources/public-resources.service';
import { UploadService } from '../upload/upload.service';
import type { AcceptedImage } from '../upload/upload.types';
import type {
  ListOwnSolutionsDto,
  ListSolutionsDto,
} from './dto/list-solutions.dto';
import {
  type ModerationSolutionResponse,
  toModerationSolutionResponse,
} from './dto/moderation-solution.response';
import {
  type OwnSolutionResponse,
  toOwnSolutionResponse,
} from './dto/own-solution.response';
import {
  type PublicSolutionResponse,
  toPublicSolutionResponse,
} from './dto/public-solution.response';
import type {
  CreateSolutionDto,
  UpdateSolutionDto,
} from './dto/solution-content.dto';
import { SolutionEditLimitService } from './solution-edit-limit.service';
import { SolutionImageLinksService } from './solution-image-links.service';
import { SolutionImagesRepository } from './solution-images.repository';
import { SolutionNotifierService } from './solution-notifier.service';
import { SolutionScanService } from './solution-scan.service';
import { SOLUTIONS_PREFIX, SOLVABLE_TYPES } from './solutions.constants';
import { SolutionsRepository } from './solutions.repository';
import type { ImageInput, ImageRow } from './solutions.types';

type PublicRow = NonNullable<
  Awaited<ReturnType<SolutionsRepository['findPublicById']>>
>;
type OwnRow = NonNullable<
  Awaited<ReturnType<SolutionsRepository['findOwnById']>>
>;

@Injectable()
export class SolutionsService {
  private readonly logger = new Logger(SolutionsService.name);

  constructor(
    private readonly repository: SolutionsRepository,
    private readonly tx: TransactionService,
    private readonly resources: PublicResourcesService,
    private readonly submission: SubmissionService,
    private readonly editLimit: SolutionEditLimitService,
    private readonly upload: UploadService,
    private readonly images: SolutionImagesRepository,
    private readonly links: SolutionImageLinksService,
    private readonly scan: SolutionScanService,
    private readonly notifier: SolutionNotifierService,
  ) {}

  async listPublic(
    resourceId: string,
    page: ListSolutionsDto,
  ): Promise<Paginated<PublicSolutionResponse>> {
    await this.resources.getType(resourceId); // NOT_FOUND when hidden
    const [rows, total] = await this.repository.findPublicPage(
      resourceId,
      page,
    );
    return new Paginated(
      await Promise.all(rows.map((row) => this.toPublic(row))),
      total,
      page,
    );
  }

  async publicDetail(id: string): Promise<PublicSolutionResponse> {
    const row = await this.repository.findPublicById(id);
    if (!row) throw new AppException(ErrorCode.NOT_FOUND);
    return this.toPublic(row);
  }

  async create(
    user: AuthUser,
    resourceId: string,
    { contentMd, images = [] }: CreateSolutionDto,
  ): Promise<OwnSolutionResponse> {
    const type = await this.resources.getType(resourceId);
    if (!SOLVABLE_TYPES.includes(type)) {
      throw new AppException(ErrorCode.INVALID_STATE);
    }
    const id = uuidV7();
    const uploadIds = images.map((image) => image.uploadId);
    const copies = await this.acceptImages(user, id, uploadIds);
    const row = await this.saveWithCopies(id, copies, async (tx) => {
      await this.repository.create(
        { id, resourceId, authorId: user.id, contentMd },
        tx,
      );
      if (copies.length > 0) await this.images.replace(id, copies, tx);
      // Without a review the solution would never reach the queue.
      await this.submission.createPendingForSolution(tx, id);
      return this.findOwn(id, tx);
    });
    this.logger.log(
      `solution submitted solutionId=${id} resourceId=${resourceId} userId=${user.id} images=${copies.length}`,
    );
    return this.finishSubmission(user, row, uploadIds);
  }

  async listOwn(
    user: AuthUser,
    { status, page, pageSize }: ListOwnSolutionsDto,
  ): Promise<Paginated<OwnSolutionResponse>> {
    const [rows, total] = await this.repository.listByAuthor(user.id, status, {
      page,
      pageSize,
    });
    const items = await Promise.all(rows.map((row) => this.toOwn(row)));
    return new Paginated(items, total, {
      page,
      pageSize,
    });
  }

  /**
   * Always back to PENDING: nobody reads new content before a moderator did. `images` is
   * the whole ordered list, kept and new ones; left out, the images do not change.
   */
  async update(
    user: AuthUser,
    id: string,
    { contentMd, images }: UpdateSolutionDto,
  ): Promise<OwnSolutionResponse> {
    const state = await this.findOwnStateOrThrow(user, id);
    if (state.status === 'REMOVED' || state.resource.status !== 'APPROVED') {
      throw new AppException(ErrorCode.INVALID_STATE);
    }
    this.assertUsable(state.images, images);
    if (images) this.upload.assertSolutionImageCount(images.length);
    // Before the work on R2, so refused edits cost nothing.
    await this.editLimit.take(id);

    const uploadIds = (images ?? []).flatMap((image) =>
      'uploadId' in image ? [image.uploadId] : [],
    );
    const copies = await this.acceptImages(user, id, uploadIds);
    let before: ImageRow[] = [];
    const row = await this.saveWithCopies(id, copies, async (tx) => {
      // The solution first, then its review, as in a moderator's decision: no deadlock.
      if (!(await this.repository.markEdited(id, user.id, contentMd, tx))) {
        throw new AppException(ErrorCode.INVALID_STATE);
      }
      // Again, now that the row is locked: another edit or the scan may have finished.
      before = await this.images.list(id, tx);
      this.assertUsable(before, images);
      if (images) {
        const added = copies.values();
        const wanted = images.flatMap((image) =>
          'imageId' in image ? image.imageId : (added.next().value ?? []),
        );
        await this.images.replace(id, wanted, tx);
      }
      await this.submission.reopenForSolution(tx, id);
      return this.findOwn(id, tx);
    });
    this.logger.log(`solution edited solutionId=${id}`);

    const left = new Set(row.images.map((image) => image.id));
    const dropped = before.filter((image) => !left.has(image.id));
    await this.upload.discard(
      dropped.map((image) => image.r2Key),
      `edited solutionId=${id}`,
    );
    return this.finishSubmission(user, row, uploadIds);
  }

  /** A public solution is only hidden (REMOVED); one waiting or rejected is deleted. */
  async remove(user: AuthUser, id: string): Promise<null> {
    await this.findOwnStateOrThrow(user, id);
    const deletedKeys = await this.tx.run(async (tx) => {
      // Locked first: waits for an approval or edit in progress, then sees its result.
      await this.repository.lock(id, tx);
      const images = await this.images.list(id, tx);
      if (await this.repository.deleteWithdrawable(id, user.id, tx)) {
        return images.map((image) => image.r2Key);
      }
      if (await this.repository.markRemovedByAuthor(id, user.id, tx)) return [];
      throw new AppException(ErrorCode.INVALID_STATE);
    });
    await this.upload.discard(deletedKeys, `deleted solutionId=${id}`);
    this.logger.log(`solution removed by its author solutionId=${id}`);
    return null;
  }

  // For moderation

  /** Any status, for moderators. */
  async findForModeration(
    id: string,
  ): Promise<ModerationSolutionResponse | null> {
    const row = await this.repository.findForModeration(id);
    return (
      row &&
      toModerationSolutionResponse(row, await this.links.forReview(row.images))
    );
  }

  /** What a moderation decision checks first; the update checks it again. */
  async findModerationState(id: string, tx?: Tx) {
    const state = await this.repository.findAccessState(id, tx);
    return (
      state && {
        status: state.status,
        authorId: state.authorId,
        allImagesClean: state.images.every((i) => i.scanStatus === 'CLEAN'),
      }
    );
  }

  /** Inside the caller's transaction, with the review decision. False: nothing changed. */
  async markApproved(
    tx: Tx,
    id: string,
    seenUpdatedAt: Date,
  ): Promise<boolean> {
    if (!(await this.repository.markApproved(id, seenUpdatedAt, tx))) {
      return false;
    }
    await this.notifier.approved(tx, id);
    return true;
  }

  async markRejected(tx: Tx, id: string, reason: string): Promise<boolean> {
    if (!(await this.repository.markRejected(id, tx))) return false;
    await this.notifier.rejected(tx, id, reason);
    return true;
  }

  /** APPROVED → REMOVED by a moderator. False: nothing changed. */
  async markRemoved(
    id: string,
    moderatorId: string,
    reason: string,
    tx?: Tx,
  ): Promise<boolean> {
    if (!tx) {
      return this.tx.run((own) =>
        this.markRemoved(id, moderatorId, reason, own),
      );
    }
    if (!(await this.repository.markRemoved(id, moderatorId, reason, tx))) {
      return false;
    }
    await this.notifier.removed(tx, id, reason, moderatorId);
    return true;
  }

  // For comments

  /** NOT_FOUND unless everyone can see the solution, and it answers this resource. */
  async assertPublicOn(resourceId: string, id: string): Promise<void> {
    if (!(await this.repository.isPublicOn(resourceId, id))) {
      throw new AppException(ErrorCode.NOT_FOUND);
    }
  }

  /** Whom to tell about a comment. Null for AI solutions and deleted accounts. */
  async findAuthorId(tx: Tx, id: string): Promise<string | null> {
    return (await this.repository.findPeople(id, tx))?.authorId ?? null;
  }

  // For voting

  /** Call first in a vote's transaction. NOT_FOUND unless everyone can see the solution. */
  async lockPublic(tx: Tx, id: string): Promise<void> {
    if (!(await this.repository.lockPublic(id, tx))) {
      throw new AppException(ErrorCode.NOT_FOUND);
    }
  }

  /** In the same transaction as the vote row. Returns the new score. */
  applyScoreChange(tx: Tx, id: string, delta: number): Promise<number> {
    return this.repository.addToScore(id, delta, tx);
  }

  private async toPublic(row: PublicRow): Promise<PublicSolutionResponse> {
    return toPublicSolutionResponse(
      row,
      await this.links.forEveryone(row.images),
    );
  }

  private async toOwn(row: OwnRow): Promise<OwnSolutionResponse> {
    return toOwnSolutionResponse(row, await this.links.forReview(row.images));
  }

  private async findOwn(id: string, tx: Tx): Promise<OwnRow> {
    const row = await this.repository.findOwnById(id, tx);
    if (!row) throw new AppException(ErrorCode.NOT_FOUND);
    return row;
  }

  /** Copies the uploads to their final keys and checks the copies. */
  private async acceptImages(
    user: AuthUser,
    id: string,
    uploadIds: string[],
  ): Promise<AcceptedImage[]> {
    if (uploadIds.length === 0) return [];
    return this.upload.acceptSolutionImages(
      user.id,
      uploadIds,
      `${SOLUTIONS_PREFIX}${id}`,
    );
  }

  /** The transaction of a submission. When it surely saved nothing, the copies go. */
  private async saveWithCopies<T>(
    id: string,
    copies: AcceptedImage[],
    work: (tx: Tx) => Promise<T>,
  ): Promise<T> {
    let readyToCommit = false;
    try {
      return await this.tx.run(async (tx) => {
        const result = await work(tx);
        readyToCommit = true;
        return result;
      });
    } catch (error) {
      if (!readyToCommit) {
        await this.upload.discard(
          copies.map((copy) => copy.r2Key),
          `solutionId=${id}`,
        );
      } else if (copies.length > 0) {
        // A failed COMMIT may still have been saved, and R2 cannot restore a deleted copy.
        // The recovery job scans it if it was saved, the orphan job deletes it if not.
        this.logger.error(
          `commit result unknown, R2 copies kept solutionId=${id}`,
        );
      }
      throw error;
    }
  }

  /** After the commit: staging goes, and images without a result are scanned. */
  private async finishSubmission(
    user: AuthUser,
    row: OwnRow,
    uploadIds: string[],
  ): Promise<OwnSolutionResponse> {
    await this.upload.removeStaging(user.id, uploadIds);
    if (row.images.some((image) => image.scanStatus !== 'CLEAN')) {
      await this.scan.queue(row.id);
    }
    return this.toOwn(row);
  }

  /**
   * Every kept image must belong to the solution and not be INFECTED. Without a new list
   * all images are kept, so a virus also stops an edit of the text alone.
   */
  private assertUsable(
    current: { id: string; scanStatus: ScanStatus }[],
    wanted: ImageInput[] | undefined,
  ) {
    const byId = new Map(current.map((image) => [image.id, image]));
    const kept = wanted
      ? wanted.flatMap((image) => ('imageId' in image ? [image.imageId] : []))
      : [...byId.keys()];
    if (kept.some((id) => !byId.has(id))) {
      throw new AppException(ErrorCode.VALIDATION_FAILED, [
        { field: 'images', issue: 'not_found' },
      ]);
    }
    if (kept.some((id) => byId.get(id)?.scanStatus === 'INFECTED')) {
      throw new AppException(ErrorCode.SCAN_NOT_CLEAN);
    }
  }

  /** Someone else's solution is NOT_FOUND unless it is public (FORBIDDEN). */
  private async findOwnStateOrThrow(user: AuthUser, id: string) {
    const state = await this.repository.findAccessState(id);
    if (!state) throw new AppException(ErrorCode.NOT_FOUND);
    if (state.authorId !== user.id) {
      const isPublic =
        state.status === 'APPROVED' && state.resource.status === 'APPROVED';
      throw new AppException(
        isPublic ? ErrorCode.FORBIDDEN : ErrorCode.NOT_FOUND,
      );
    }
    return state;
  }
}
