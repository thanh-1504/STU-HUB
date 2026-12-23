import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { Tx } from '../../core/prisma/prisma.types';
import type { ResourceStatus } from '../../generated/prisma/enums';
import { type PageQuery, toSkipTake } from '../../shared/utils/pagination';
import { WITHDRAWABLE_STATUSES } from './resources.constants';
import {
  accessStateSelect,
  duplicateSelect,
  fileLinkSelect,
  moderationResourceSelect,
  moderationStateSelect,
  ownResourceSelect,
  scanTargetSelect,
} from './resources.selects';
import type {
  NewResource,
  NewResourceFile,
  ResourceChanges,
} from './resources.types';

@Injectable()
export class ResourcesRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Files that still block these hashes, with their resource. */
  findFilesByDedupeKeys(dedupeKeys: string[], tx: Tx = this.prisma) {
    return tx.resourceFile.findMany({
      where: { dedupeKey: { in: dedupeKeys } },
      select: duplicateSelect,
    });
  }

  createWithFiles(
    resource: NewResource,
    files: NewResourceFile[],
    tx: Tx = this.prisma,
  ) {
    return tx.resource.create({
      data: { ...resource, files: { create: files } },
      select: { id: true },
    });
  }

  findOwnById(id: string, tx: Tx = this.prisma) {
    return tx.resource.findUnique({ where: { id }, select: ownResourceSelect });
  }

  findAccessState(id: string, tx: Tx = this.prisma) {
    return tx.resource.findUnique({ where: { id }, select: accessStateSelect });
  }

  listByUploader(
    uploaderId: string,
    status: ResourceStatus | undefined,
    page: PageQuery,
    tx: Tx = this.prisma,
  ) {
    const where = { uploaderId, status };
    return Promise.all([
      tx.resource.findMany({
        where,
        select: ownResourceSelect,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...toSkipTake(page),
      }),
      tx.resource.count({ where }),
    ]);
  }

  /** Updates only while the resource is the uploader's and still PENDING. */
  async updatePending(
    id: string,
    uploaderId: string,
    changes: ResourceChanges,
    tx: Tx = this.prisma,
  ) {
    const { count } = await tx.resource.updateMany({
      where: { id, uploaderId, status: 'PENDING' },
      data: changes,
    });
    return count === 1;
  }

  findFileKeys(resourceId: string, tx: Tx = this.prisma) {
    return tx.resourceFile.findMany({
      where: { resourceId },
      select: { r2Key: true },
    });
  }

  findForModeration(id: string, tx: Tx = this.prisma) {
    return tx.resource.findUnique({
      where: { id },
      select: moderationResourceSelect,
    });
  }

  findModerationState(id: string, tx: Tx = this.prisma) {
    return tx.resource.findUnique({
      where: { id },
      select: moderationStateSelect,
    });
  }

  /**
   * PENDING → APPROVED, only while every file is CLEAN and the content is still the version
   * the moderator saw (all checked in the same statement).
   */
  async markApproved(id: string, seenUpdatedAt: Date, tx: Tx = this.prisma) {
    const { count } = await tx.resource.updateMany({
      where: {
        id,
        status: 'PENDING',
        updatedAt: seenUpdatedAt,
        files: { none: { scanStatus: { not: 'CLEAN' } } },
      },
      data: { status: 'APPROVED', approvedAt: new Date() },
    });
    return count === 1;
  }

  /** PENDING → REJECTED. Call releaseDedupeKeys in the same transaction. */
  async markRejected(id: string, tx: Tx = this.prisma) {
    const { count } = await tx.resource.updateMany({
      where: { id, status: 'PENDING' },
      data: { status: 'REJECTED' },
    });
    return count === 1;
  }

  /** Lets the same files be sent again; infected files stay blocked. */
  releaseDedupeKeys(resourceId: string, tx: Tx = this.prisma) {
    return tx.resourceFile.updateMany({
      where: { resourceId, scanStatus: { not: 'INFECTED' } },
      data: { dedupeKey: null },
    });
  }

  /** APPROVED → REMOVED with who, when and why. Files keep their dedupeKey. */
  async markRemoved(
    id: string,
    removedById: string,
    reason: string,
    tx: Tx = this.prisma,
  ) {
    const { count } = await tx.resource.updateMany({
      where: { id, status: 'APPROVED' },
      data: {
        status: 'REMOVED',
        removalReason: reason,
        removedAt: new Date(),
        removedById,
      },
    });
    return count === 1;
  }

  findFileForLink(resourceId: string, fileId: string, tx: Tx = this.prisma) {
    return tx.resourceFile.findFirst({
      where: { id: fileId, resourceId },
      select: fileLinkSelect,
    });
  }

  /**
   * One statement, so the row and the counter always agree. Counts a person once per
   * resource, never the uploader, and only while the resource is public. By hand, because
   * an update through Prisma would also change `updatedAt`, the version moderators approve.
   */
  countDownload(userId: string, resourceId: string, tx: Tx = this.prisma) {
    return tx.$executeRaw`
      WITH added AS (
        INSERT INTO resource_downloads (user_id, resource_id)
        SELECT ${userId}::uuid, r.id FROM resources r
        WHERE r.id = ${resourceId}::uuid AND r.status = 'APPROVED'
          AND r.uploader_id IS DISTINCT FROM ${userId}::uuid
        ON CONFLICT DO NOTHING
        RETURNING resource_id
      )
      UPDATE resources r SET download_count = r.download_count + 1
      FROM added WHERE r.id = added.resource_id`;
  }

  findScanTarget(id: string, tx: Tx = this.prisma) {
    return tx.resource.findUnique({ where: { id }, select: scanTargetSelect });
  }

  async exists(id: string, tx: Tx = this.prisma) {
    return (await tx.resource.count({ where: { id } })) > 0;
  }

  /** Holds a resource until the transaction ends. False when it is gone. */
  async lock(id: string, tx: Tx) {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM resources WHERE id = ${id}::uuid FOR UPDATE`;
    return rows.length === 1;
  }

  /** Only a new `updatedAt`: what a moderator read before is no longer the latest version. */
  touch(id: string, tx: Tx) {
    return tx.resource.update({
      where: { id },
      data: { updatedAt: new Date() },
      select: { id: true },
    });
  }

  /** Writes a scan result only while the file is still PENDING. */
  async setScanResult(
    fileId: string,
    scanStatus: 'CLEAN' | 'INFECTED',
    tx: Tx = this.prisma,
  ) {
    const { count } = await tx.resourceFile.updateMany({
      where: { id: fileId, scanStatus: 'PENDING' },
      data: { scanStatus },
    });
    return count === 1;
  }

  /** Blocks an infected file again after a rejection cleared its key. May throw P2002. */
  restoreDedupeKey(fileId: string, sha256: string, tx: Tx = this.prisma) {
    return tx.resourceFile.updateMany({
      where: { id: fileId, dedupeKey: null, scanStatus: 'INFECTED' },
      data: { dedupeKey: sha256 },
    });
  }

  /**
   * Resources with a file from before `before` that still waits for its scan, or that is
   * INFECTED while the resource was never rejected.
   */
  async findStuckScans(before: Date, limit: number, tx: Tx = this.prisma) {
    const rows = await tx.resourceFile.findMany({
      where: {
        createdAt: { lt: before },
        OR: [
          { scanStatus: 'PENDING' },
          { scanStatus: 'INFECTED', resource: { status: 'PENDING' } },
        ],
      },
      select: { resourceId: true },
      distinct: ['resourceId'],
      orderBy: { resourceId: 'asc' },
      take: limit,
    });
    return rows.map((row) => row.resourceId);
  }

  /** Which of these R2 keys a file row still points to. */
  async findKnownKeys(keys: string[], tx: Tx = this.prisma) {
    const rows = await tx.resourceFile.findMany({
      where: { r2Key: { in: keys } },
      select: { r2Key: true },
    });
    return new Set(rows.map((row) => row.r2Key));
  }

  /** Hard delete, only when the uploader may withdraw it. Files, reviews and reports cascade. */
  async deleteWithdrawable(
    id: string,
    uploaderId: string,
    tx: Tx = this.prisma,
  ) {
    const { count } = await tx.resource.deleteMany({
      where: {
        id,
        uploaderId,
        status: { in: WITHDRAWABLE_STATUSES },
        files: { none: { scanStatus: 'INFECTED' } },
      },
    });
    return count === 1;
  }
}
