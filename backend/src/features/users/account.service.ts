import { Injectable, Logger } from '@nestjs/common';
import { TransactionService } from '../../core/prisma/transaction.service';
import { AppException } from '../../shared/errors/app.exception';
import { ErrorCode } from '../../shared/errors/error-code';
import type { AuthUser } from '../../shared/types/auth-user';
import { Paginated } from '../../shared/utils/pagination';
import { TokenService } from '../auth/token.service';
import { AccountRepository } from './account.repository';
import type { AccountChanges } from './account.types';
import type { ListUsersDto } from './dto/account.dto';
import {
  type AccountResponse,
  toAccountResponse,
} from './dto/account.response';

/** What admins do to other people's accounts. */
@Injectable()
export class AccountService {
  private readonly logger = new Logger(AccountService.name);

  constructor(
    private readonly repository: AccountRepository,
    private readonly tx: TransactionService,
    private readonly tokens: TokenService,
  ) {}

  async list({
    page,
    pageSize,
    ...filters
  }: ListUsersDto): Promise<Paginated<AccountResponse>> {
    const [rows, total] = await this.repository.findPage(filters, {
      page,
      pageSize,
    });
    return new Paginated(rows.map(toAccountResponse), total, {
      page,
      pageSize,
    });
  }

  /**
   * There is always an admin left: nobody changes themselves, and of two admins who demote
   * each other at once the second finds, once the lock is free, that they are no longer one.
   */
  async update(
    admin: AuthUser,
    rawId: string,
    changes: AccountChanges,
  ): Promise<AccountResponse> {
    // The path accepts capitals; ids from the database have none.
    const id = rawId.toLowerCase();
    if (id === admin.id) throw new AppException(ErrorCode.FORBIDDEN);
    const row = await this.tx.run(async (tx) => {
      const locked = await this.repository.lock([admin.id, id], tx);
      const actor = locked.find((user) => user.id === admin.id);
      if (actor?.role !== 'ADMIN' || actor.status !== 'ACTIVE') {
        throw new AppException(ErrorCode.FORBIDDEN);
      }
      const target = locked.find((user) => user.id === id);
      if (!target) throw new AppException(ErrorCode.NOT_FOUND);
      const isPromotion =
        (changes.role !== undefined && changes.role !== 'USER') ||
        changes.isTrusted === true;
      // Nobody has proved yet that this address is theirs.
      if (isPromotion && !target.emailVerifiedAt) {
        throw new AppException(ErrorCode.INVALID_STATE);
      }
      const updated = await this.repository.update(id, changes, tx);
      // Again when the ban ends: a sign-in at the moment of the ban may have left a session.
      const endsBan = changes.status === 'ACTIVE' && target.status === 'BANNED';
      if (changes.status === 'BANNED' || endsBan) {
        await this.tokens.revokeAllOfUser(id, tx);
      }
      return updated;
    });
    this.logger.log(
      `account changed userId=${id} role=${row.role} status=${row.status} isTrusted=${row.isTrusted} by=${admin.id}`,
    );
    return toAccountResponse(row);
  }
}
