import { Injectable } from '@nestjs/common';
import type { Tx } from '../../core/prisma/prisma.types';
import { NotificationsService } from '../notifications/notifications.service';
import { SolutionsRepository } from './solutions.repository';

/**
 * Tells people about decisions on solutions, in the transaction of the decision. Apart from
 * SolutionsService, because the virus scan rejects too and SolutionsService depends on it.
 */
@Injectable()
export class SolutionNotifierService {
  constructor(
    private readonly repository: SolutionsRepository,
    private readonly notifications: NotificationsService,
  ) {}

  async approved(tx: Tx, solutionId: string): Promise<void> {
    const people = await this.repository.findPeople(solutionId, tx);
    if (!people) return;
    const { authorId, resourceId, resource } = people;
    await this.notifications.notify(tx, {
      type: 'SOLUTION_APPROVED',
      userId: authorId,
      resourceId,
      solutionId,
    });
    await this.notifications.notifyNewSolution(
      tx,
      { userId: resource.uploaderId, resourceId, solutionId },
      authorId,
    );
  }

  rejected(tx: Tx, solutionId: string, reason: string): Promise<void> {
    return this.tellAuthor(tx, solutionId, 'SOLUTION_REJECTED', reason);
  }

  removed(
    tx: Tx,
    solutionId: string,
    reason: string,
    moderatorId: string,
  ): Promise<void> {
    return this.tellAuthor(
      tx,
      solutionId,
      'SOLUTION_REMOVED',
      reason,
      moderatorId,
    );
  }

  private async tellAuthor(
    tx: Tx,
    solutionId: string,
    type: 'SOLUTION_REJECTED' | 'SOLUTION_REMOVED',
    reason: string,
    actorId?: string,
  ) {
    const people = await this.repository.findPeople(solutionId, tx);
    if (!people) return;
    await this.notifications.notify(
      tx,
      {
        type,
        reason,
        userId: people.authorId,
        resourceId: people.resourceId,
        solutionId,
      },
      actorId,
    );
  }
}
