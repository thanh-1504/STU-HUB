import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { Tx } from '../../core/prisma/prisma.types';
import type { AcceptedImage } from '../upload/upload.types';
import { imageSelect, scanTargetSelect } from './solutions.selects';

/** Above every real position: a free place while images change order. */
const PARKED_POSITION = 1000;

@Injectable()
export class SolutionImagesRepository {
  constructor(private readonly prisma: PrismaService) {}

  list(solutionId: string, tx: Tx = this.prisma) {
    return tx.solutionImage.findMany({
      where: { solutionId },
      select: imageSelect,
      orderBy: { position: 'asc' },
    });
  }

  /**
   * Makes `wanted` the images of the solution, in this order: an id keeps that image with
   * its scan result, a new image is added, all others are deleted. The caller holds the
   * solution row.
   */
  async replace(
    solutionId: string,
    wanted: readonly (string | AcceptedImage)[],
    tx: Tx,
  ): Promise<void> {
    const kept = wanted.filter((image) => typeof image === 'string');
    await tx.solutionImage.deleteMany({
      where: { solutionId, id: { notIn: kept } },
    });
    // (solution_id, position) is unique, so two images cannot swap places directly.
    await tx.solutionImage.updateMany({
      where: { solutionId },
      data: { position: { increment: PARKED_POSITION } },
    });
    for (const [position, image] of wanted.entries()) {
      if (typeof image === 'string') {
        await tx.solutionImage.update({
          where: { id: image, solutionId },
          data: { position },
          select: { id: true },
        });
      } else {
        await tx.solutionImage.create({
          data: {
            solutionId,
            r2Key: image.r2Key,
            mimeType: image.mimeType,
            sizeBytes: BigInt(image.sizeBytes),
            sha256: image.sha256,
            position,
          },
          select: { id: true },
        });
      }
    }
  }

  // For the background jobs

  findScanTarget(solutionId: string, tx: Tx = this.prisma) {
    return tx.solution.findUnique({
      where: { id: solutionId },
      select: scanTargetSelect,
    });
  }

  async exists(id: string, tx: Tx = this.prisma) {
    return (await tx.solutionImage.count({ where: { id } })) > 0;
  }

  /** Writes a scan result only while the image is still PENDING. */
  async setScanResult(
    id: string,
    scanStatus: 'CLEAN' | 'INFECTED',
    tx: Tx = this.prisma,
  ) {
    const { count } = await tx.solutionImage.updateMany({
      where: { id, scanStatus: 'PENDING' },
      data: { scanStatus },
    });
    return count === 1;
  }

  /**
   * Solutions with an image from before `before` that still waits for its scan, or that is
   * INFECTED while the solution was never rejected.
   */
  async findStuckScans(before: Date, limit: number, tx: Tx = this.prisma) {
    const rows = await tx.solutionImage.findMany({
      where: {
        createdAt: { lt: before },
        OR: [
          { scanStatus: 'PENDING' },
          { scanStatus: 'INFECTED', solution: { status: 'PENDING' } },
        ],
      },
      select: { solutionId: true },
      distinct: ['solutionId'],
      orderBy: { solutionId: 'asc' },
      take: limit,
    });
    return rows.map((row) => row.solutionId);
  }

  /** Which of these R2 keys an image row still points to. */
  async findKnownKeys(keys: string[], tx: Tx = this.prisma) {
    const rows = await tx.solutionImage.findMany({
      where: { r2Key: { in: keys } },
      select: { r2Key: true },
    });
    return new Set(rows.map((row) => row.r2Key));
  }
}
