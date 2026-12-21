import { Injectable } from '@nestjs/common';
import type { Tx } from '../../core/prisma/prisma.types';
import { AppException } from '../../shared/errors/app.exception';
import { ErrorCode } from '../../shared/errors/error-code';
import { toUserResponse, UserResponse } from './dto/user.response';
import { UsersRepository } from './users.repository';
import type { NewUnverifiedUser } from './users.types';

@Injectable()
export class UsersService {
  constructor(private readonly repository: UsersRepository) {}

  findCredentialsByEmail(email: string, tx?: Tx) {
    return this.repository.findCredentialsByEmail(email, tx);
  }

  findAuthState(id: string, tx?: Tx) {
    return this.repository.findAuthState(id, tx);
  }

  async getProfile(id: string, tx?: Tx): Promise<UserResponse> {
    const row = await this.repository.findProfile(id, tx);
    if (!row) throw new AppException(ErrorCode.UNAUTHENTICATED);
    return toUserResponse(row);
  }

  createUnverified(tx: Tx, data: NewUnverifiedUser) {
    return this.repository.createUnverified(data, tx);
  }

  replaceUnverified(tx: Tx, data: NewUnverifiedUser) {
    return this.repository.replaceUnverified(data, tx);
  }

  markVerified(tx: Tx, id: string, at: Date) {
    return this.repository.markVerified(id, at, tx);
  }

  setPasswordHash(tx: Tx, id: string, passwordHash: string) {
    return this.repository.setPasswordHash(id, passwordHash, tx);
  }

  async updateDisplayName(
    id: string,
    displayName: string,
  ): Promise<UserResponse> {
    return toUserResponse(
      await this.repository.updateDisplayName(id, displayName),
    );
  }
}
