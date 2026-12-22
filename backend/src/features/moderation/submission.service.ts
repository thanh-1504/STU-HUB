import { Injectable, Logger } from '@nestjs/common';
import type { Tx } from '../../core/prisma/prisma.types';
import { SubmissionRepository } from './submission.repository';
import type {
  ResourceDecision,
  ReviewHistoryItem,
  ReviewTarget,
  SolutionDecision,
} from './submission.types';

/** The only writer of ModerationReview. Other features call it inside their transaction. */
@Injectable()
export class SubmissionService {
  private readonly logger = new Logger(SubmissionService.name);

  constructor(private readonly repository: SubmissionRepository) {}

  async createPendingForResource(tx: Tx, resourceId: string): Promise<void> {
    await this.repository.createPending({ resourceId }, tx);
  }

  async createPendingForSolution(tx: Tx, solutionId: string): Promise<void> {
    await this.repository.createPending({ solutionId }, tx);
  }

  /**
   * After an edit: the open review stays, without its old AI score; a decided one is
   * history, so a new review opens. The caller already locked the solution row, so two
   * edits cannot open two reviews.
   */
  async reopenForSolution(tx: Tx, solutionId: string): Promise<void> {
    if (await this.repository.clearRiskOfPending({ solutionId }, tx)) return;
    await this.repository.createPending({ solutionId }, tx);
  }

  /**
   * Decides the pending review, only while it is undecided. False when there was none
   * (another reviewer, or the virus scan, decided first): the caller rolls back.
   */
  decideResource(
    tx: Tx,
    { resourceId, ...decision }: ResourceDecision,
  ): Promise<boolean> {
    return this.decide(tx, { resourceId }, decision);
  }

  /** The same for a solution. */
  decideSolution(
    tx: Tx,
    { solutionId, ...decision }: SolutionDecision,
  ): Promise<boolean> {
    return this.decide(tx, { solutionId }, decision);
  }

  /** Every review of a resource, newest first. */
  listForResource(resourceId: string): Promise<ReviewHistoryItem[]> {
    return this.list({ resourceId });
  }

  /** Every review of a solution, newest first: one per edit after a decision. */
  listForSolution(solutionId: string): Promise<ReviewHistoryItem[]> {
    return this.list({ solutionId });
  }

  private async decide(
    tx: Tx,
    target: ReviewTarget,
    { decision, reviewerId, reason }: Omit<ResourceDecision, 'resourceId'>,
  ): Promise<boolean> {
    const count = await this.repository.decidePending(
      target,
      decision,
      reviewerId,
      reason,
      tx,
    );
    if (count > 1) {
      // One pending review per item is the rule; say so if it was ever broken.
      this.logger.error(
        `item had ${count} pending reviews target=${JSON.stringify(target)}`,
      );
    }
    return count > 0;
  }

  private async list(target: ReviewTarget): Promise<ReviewHistoryItem[]> {
    const rows = await this.repository.list(target);
    return rows.map((row) => ({
      id: row.id,
      decision: row.decision,
      reason: row.reason,
      reviewer: row.reviewer && {
        id: row.reviewer.id,
        displayName: row.reviewer.displayName,
      },
      aiRiskLevel: row.aiRiskLevel,
      aiRiskScore: row.aiRiskScore,
      aiReasons: row.aiReasons,
      decidedAt: row.decidedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    }));
  }
}
