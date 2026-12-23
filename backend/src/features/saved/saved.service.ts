import { Injectable } from '@nestjs/common';
import { TransactionService } from '../../core/prisma/transaction.service';
import { AppException } from '../../shared/errors/app.exception';
import { ErrorCode } from '../../shared/errors/error-code';
import type { AuthUser } from '../../shared/types/auth-user';
import { Paginated } from '../../shared/utils/pagination';
import { PublicResourcesService } from '../resources/public-resources.service';
import type { ListSavedDto } from './dto/list-saved.dto';
import type {
  SavedResourceResponse,
  SavedStateResponse,
} from './dto/saved.response';
import { MAX_SAVED } from './saved.constants';
import { SavedRepository } from './saved.repository';

/** The resources a student keeps for later. Private to that student. */
@Injectable()
export class SavedService {
  constructor(
    private readonly repository: SavedRepository,
    private readonly tx: TransactionService,
    private readonly resources: PublicResourcesService,
  ) {}

  /** Repeatable: saving twice keeps the first date, also at the limit. */
  async save(user: AuthUser, resourceId: string): Promise<SavedStateResponse> {
    await this.resources.getType(resourceId); // NOT_FOUND when hidden
    await this.tx.run(async (tx) => {
      // The lock comes first, so parallel saves cannot pass the limit together.
      await this.repository.lockUser(tx, user.id);
      if (await this.repository.exists(user.id, resourceId, tx)) return;
      if ((await this.repository.countPublic(user.id, tx)) >= MAX_SAVED) {
        throw new AppException(ErrorCode.INVALID_STATE);
      }
      await this.repository.create(user.id, resourceId, tx);
    });
    return { saved: true };
  }

  /** Works for hidden resources and for ones that were never saved. */
  async unsave(
    user: AuthUser,
    resourceId: string,
  ): Promise<SavedStateResponse> {
    await this.repository.delete(user.id, resourceId);
    return { saved: false };
  }

  async list(
    user: AuthUser,
    page: ListSavedDto,
  ): Promise<Paginated<SavedResourceResponse>> {
    const [rows, total] = await this.repository.findPublicPage(user.id, page);
    const cards = await this.resources.listCards(
      rows.map((row) => row.resourceId),
    );
    const byId = new Map(cards.map((card) => [card.id, card]));
    // One hidden between the two queries is left out.
    const items = rows.flatMap(({ resourceId, createdAt }) => {
      const card = byId.get(resourceId);
      return card ? [{ ...card, savedAt: createdAt.toISOString() }] : [];
    });
    return new Paginated(items, total, page);
  }

  listIds(user: AuthUser): Promise<string[]> {
    return this.repository.findPublicIds(user.id);
  }
}
