import { Injectable, Logger } from '@nestjs/common';
import { JobsService } from '../../core/jobs/jobs.service';
import type { Tx } from '../../core/prisma/prisma.types';
import { TransactionService } from '../../core/prisma/transaction.service';
import { StorageService } from '../../core/storage/storage.service';
import { AppException } from '../../shared/errors/app.exception';
import { ErrorCode } from '../../shared/errors/error-code';
import type { AuthUser } from '../../shared/types/auth-user';
import { Paginated } from '../../shared/utils/pagination';
import { uuidV7 } from '../../shared/utils/uuid-v7';
import { CatalogService } from '../catalog/catalog.service';
import { SubmissionService } from '../moderation/submission.service';
import { NotificationsService } from '../notifications/notifications.service';
import type { NewNotification } from '../notifications/notifications.types';
import type { AcceptedFile } from '../upload/upload.types';
import { UploadService } from '../upload/upload.service';
import type { CreateResourceDto } from './dto/create-resource.dto';
import type { FileLinkResponse } from './dto/file-link.response';
import type { ListOwnResourcesDto } from './dto/list-own-resources.dto';
import {
  OwnResourceResponse,
  toOwnResourceResponse,
} from './dto/own-resource.response';
import type { UpdateResourceDto } from './dto/update-resource.dto';
import {
  ModerationResourceResponse,
  toModerationResourceResponse,
} from './dto/moderation-resource.response';
import {
  FILE_LINK_TTL_SEC,
  PREVIEWABLE_KINDS,
  PROCESS_RESOURCE_JOB,
} from './resources.constants';
import { isUniqueViolation } from '../../shared/utils/prisma-errors';
import { ResourcesRepository } from './resources.repository';
import type { ResourceDetails } from './resources.types';

const invalid = (field: string, issue: string) =>
  new AppException(ErrorCode.VALIDATION_FAILED, [{ field, issue }]);

@Injectable()
export class ResourcesService {
  private readonly logger = new Logger(ResourcesService.name);

  constructor(
    private readonly repository: ResourcesRepository,
    private readonly tx: TransactionService,
    private readonly catalog: CatalogService,
    private readonly upload: UploadService,
    private readonly submission: SubmissionService,
    private readonly jobs: JobsService,
    private readonly storage: StorageService,
    private readonly notifications: NotificationsService,
  ) {}

  async create(
    user: AuthUser,
    dto: CreateResourceDto,
  ): Promise<OwnResourceResponse> {
    this.assertExamTerm(dto);
    await this.assertSubjectAndLecturer(dto);
    const resourceId = uuidV7();
    const files = await this.upload.acceptFiles(
      user.id,
      dto.files,
      `resources/${resourceId}`,
    );
    let created: OwnResourceResponse;
    let readyToCommit = false;
    try {
      await this.assertNotDuplicate(files);
      created = await this.tx.run(async (tx) => {
        await this.repository.createWithFiles(
          {
            id: resourceId,
            type: dto.type,
            subjectId: dto.subjectId,
            uploaderId: user.id,
            title: dto.title,
            description: dto.description ?? null,
            academicYear: dto.academicYear,
            semester: dto.semester ?? null,
            examTerm: dto.examTerm ?? null,
            lecturerId: dto.lecturerId ?? null,
          },
          files.map((file, index) => ({
            // Increasing ids keep the files in upload order.
            id: uuidV7(Date.now() + index),
            r2Key: file.r2Key,
            originalName: file.originalName,
            mimeType: file.mimeType,
            fileKind: file.fileKind,
            sizeBytes: BigInt(file.sizeBytes),
            sha256: file.sha256,
            dedupeKey: file.sha256,
          })),
          tx,
        );
        await this.submission.createPendingForResource(tx, resourceId);
        // Read here: once committed, nothing may turn a success into an error.
        const response = await this.getOwn(resourceId, tx);
        readyToCommit = true;
        return response;
      });
    } catch (error) {
      if (!readyToCommit) {
        // Certainly not saved, so the copies belong to nothing.
        await this.upload.discard(
          files.map((file) => file.r2Key),
          `resourceId=${resourceId}`,
        );
        // Someone submitted the same file at the same moment: the unique dedupeKey stopped this one.
        if (isUniqueViolation(error)) {
          throw new AppException(ErrorCode.DUPLICATE_FILE);
        }
        throw error;
      }
      const saved = await this.findAfterFailedCommit(resourceId);
      if (!saved) throw error;
      created = saved;
    }

    await this.upload.removeStaging(
      user.id,
      dto.files.map((file) => file.uploadId),
    );
    this.logger.log(
      `resource submitted resourceId=${resourceId} userId=${user.id} files=${files.length}`,
    );
    await this.queueProcessing(resourceId);
    return created;
  }

  /** After commit. A failure only logs: the recovery job queues it again later. */
  async queueProcessing(resourceId: string): Promise<void> {
    try {
      await this.jobs.send(
        PROCESS_RESOURCE_JOB,
        { resourceId },
        { singletonKey: resourceId },
      );
    } catch (error) {
      const name = error instanceof Error ? error.name : typeof error;
      this.logger.warn(
        `could not queue the scan resourceId=${resourceId} error=${name}`,
      );
    }
  }

  /** Any status, for moderators. */
  async findForModeration(
    id: string,
  ): Promise<ModerationResourceResponse | null> {
    const row = await this.repository.findForModeration(id);
    return row && toModerationResourceResponse(row);
  }

  /** What a moderation decision checks first; the update checks it again. */
  async findModerationState(id: string, tx?: Tx) {
    const state = await this.repository.findModerationState(id, tx);
    return (
      state && {
        status: state.status,
        uploaderId: state.uploaderId,
        allFilesClean: state.files.every((f) => f.scanStatus === 'CLEAN'),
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
    await this.notifyUploader(tx, id, { type: 'RESOURCE_APPROVED' });
    return true;
  }

  /** PENDING → REJECTED and the clean files may be sent again. False: nothing changed. */
  async markRejected(tx: Tx, id: string, reason: string): Promise<boolean> {
    if (!(await this.repository.markRejected(id, tx))) return false;
    await this.repository.releaseDedupeKeys(id, tx);
    await this.notifyUploader(tx, id, { type: 'RESOURCE_REJECTED', reason });
    return true;
  }

  /** APPROVED → REMOVED. False: nothing changed. */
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
    await this.notifyUploader(
      tx,
      id,
      { type: 'RESOURCE_REMOVED', reason },
      moderatorId,
    );
    return true;
  }

  private async notifyUploader(
    tx: Tx,
    resourceId: string,
    event: Pick<NewNotification, 'type' | 'reason'>,
    actorId?: string,
  ) {
    const state = await this.repository.findModerationState(resourceId, tx);
    await this.notifications.notify(
      tx,
      { ...event, resourceId, userId: state?.uploaderId ?? null },
      actorId,
    );
  }

  /**
   * A 5-minute link to one file. Who may open it: anyone for an APPROVED resource,
   * otherwise only the uploader and staff; everyone else gets NOT_FOUND. A file that is not
   * CLEAN is never served, not even to staff.
   */
  async fileLink(
    user: AuthUser | undefined,
    resourceId: string,
    fileId: string,
    disposition: 'inline' | 'attachment',
  ): Promise<FileLinkResponse> {
    const file = await this.repository.findFileForLink(resourceId, fileId);
    if (!file) throw new AppException(ErrorCode.NOT_FOUND);
    const { status, uploaderId } = file.resource;
    const mayOpen =
      status === 'APPROVED' ||
      (user !== undefined &&
        (user.id === uploaderId ||
          user.role === 'MODERATOR' ||
          user.role === 'ADMIN'));
    if (!mayOpen) throw new AppException(ErrorCode.NOT_FOUND);
    if (file.scanStatus !== 'CLEAN') {
      throw new AppException(ErrorCode.SCAN_NOT_CLEAN);
    }
    if (
      disposition === 'inline' &&
      !PREVIEWABLE_KINDS.includes(file.fileKind)
    ) {
      throw new AppException(ErrorCode.INVALID_FILE_TYPE);
    }
    const expiresAt = new Date(Date.now() + FILE_LINK_TTL_SEC * 1000);
    const url = await this.storage.createDownloadUrl(file.r2Key, {
      disposition,
      fileName: file.originalName,
      contentType: file.mimeType,
      expiresInSec: FILE_LINK_TTL_SEC,
    });
    return { url, expiresAt: expiresAt.toISOString() };
  }

  /** A link to save the file, and one more in `downloadCount` for a new person. */
  async download(
    user: AuthUser,
    resourceId: string,
    fileId: string,
  ): Promise<FileLinkResponse> {
    const link = await this.fileLink(user, resourceId, fileId, 'attachment');
    try {
      await this.repository.countDownload(user.id, resourceId);
    } catch (error) {
      // The student came for the file; a missing count is no reason to refuse it.
      this.logger.error(
        `download not counted resourceId=${resourceId}`,
        error instanceof Error ? error.stack : undefined,
      );
    }
    return link;
  }

  async listOwn(
    user: AuthUser,
    { status, page, pageSize }: ListOwnResourcesDto,
  ): Promise<Paginated<OwnResourceResponse>> {
    const [rows, total] = await this.repository.listByUploader(
      user.id,
      status,
      { page, pageSize },
    );
    return new Paginated(rows.map(toOwnResourceResponse), total, {
      page,
      pageSize,
    });
  }

  async update(
    user: AuthUser,
    id: string,
    dto: UpdateResourceDto,
  ): Promise<OwnResourceResponse> {
    const state = await this.findOwnStateOrThrow(user, id);
    if (state.status !== 'PENDING') {
      throw new AppException(ErrorCode.INVALID_STATE);
    }
    const next = {
      type: state.type,
      subjectId: dto.subjectId ?? state.subjectId,
      examTerm: dto.examTerm === undefined ? state.examTerm : dto.examTerm,
      lecturerId:
        dto.lecturerId === undefined ? state.lecturerId : dto.lecturerId,
    };
    this.assertExamTerm(next);
    // An unchanged pair is not checked again: it must not block an edit of the title.
    if (
      next.subjectId !== state.subjectId ||
      next.lecturerId !== state.lecturerId
    ) {
      await this.assertSubjectAndLecturer(next);
    }

    // Conditional on PENDING: a moderator may decide while this request runs.
    if (!(await this.repository.updatePending(id, user.id, dto))) {
      throw new AppException(ErrorCode.INVALID_STATE);
    }
    this.logger.log(`resource edited resourceId=${id}`);
    return this.getOwn(id);
  }

  /** Hard delete while PENDING or REJECTED without an infected file; then the R2 objects go. */
  async withdraw(user: AuthUser, id: string): Promise<null> {
    await this.findOwnStateOrThrow(user, id);
    const keys = (await this.repository.findFileKeys(id)).map((f) => f.r2Key);
    if (!(await this.repository.deleteWithdrawable(id, user.id))) {
      throw new AppException(ErrorCode.INVALID_STATE);
    }
    await this.upload.discard(keys, `withdrawn resourceId=${id}`);
    this.logger.log(`resource withdrawn resourceId=${id}`);
    return null;
  }

  /**
   * A failed COMMIT may still have been saved (its answer got lost). When the row cannot be
   * found, the commit may still be running: the copies stay, because R2 cannot restore them.
   */
  private async findAfterFailedCommit(
    id: string,
  ): Promise<OwnResourceResponse | null> {
    try {
      const saved = await this.getOwn(id);
      this.logger.warn(`commit failed but was saved resourceId=${id}`);
      return saved;
    } catch {
      this.logger.error(
        `commit result unknown, R2 copies kept resourceId=${id}`,
      );
      return null;
    }
  }

  private async getOwn(id: string, tx?: Tx): Promise<OwnResourceResponse> {
    const row = await this.repository.findOwnById(id, tx);
    if (!row) throw new AppException(ErrorCode.NOT_FOUND);
    return toOwnResourceResponse(row);
  }

  /**
   * Someone else's resource is NOT_FOUND unless it is APPROVED (FORBIDDEN), so that pending
   * items of other users stay invisible.
   */
  private async findOwnStateOrThrow(user: AuthUser, id: string) {
    const state = await this.repository.findAccessState(id);
    if (!state) throw new AppException(ErrorCode.NOT_FOUND);
    if (state.uploaderId !== user.id) {
      throw new AppException(
        state.status === 'APPROVED' ? ErrorCode.FORBIDDEN : ErrorCode.NOT_FOUND,
      );
    }
    return state;
  }

  private assertExamTerm(details: ResourceDetails) {
    if (details.examTerm && details.type !== 'EXAM') {
      throw invalid('examTerm', 'not_allowed');
    }
  }

  private async assertSubjectAndLecturer(details: ResourceDetails) {
    const subjectFaculty = await this.catalog.findSubjectFaculty(
      details.subjectId,
    );
    if (!subjectFaculty) throw invalid('subjectId', 'not_found');
    if (!details.lecturerId) return;
    const lecturerFaculty = await this.catalog.findLecturerFaculty(
      details.lecturerId,
    );
    if (!lecturerFaculty) throw invalid('lecturerId', 'not_found');
    if (lecturerFaculty !== subjectFaculty) {
      throw invalid('lecturerId', 'wrong_faculty');
    }
  }

  private async assertNotDuplicate(files: AcceptedFile[]) {
    const hashes = files.map((file) => file.sha256);
    if (new Set(hashes).size !== hashes.length) {
      throw new AppException(ErrorCode.DUPLICATE_FILE);
    }
    const existing = await this.repository.findFilesByDedupeKeys(hashes);
    if (
      existing.some(
        (file) =>
          file.scanStatus === 'INFECTED' || file.resource.status === 'REMOVED',
      )
    ) {
      throw new AppException(ErrorCode.FILE_BLOCKED);
    }
    if (existing.length === 0) return;
    // Point to the existing resource only when everyone may see it.
    const approved = existing.find(
      (file) => file.resource.status === 'APPROVED',
    );
    throw new AppException(
      ErrorCode.DUPLICATE_FILE,
      approved && { resourceId: approved.resource.id },
    );
  }
}
