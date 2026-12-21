import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { Tx } from '../../core/prisma/prisma.types';
import { profileSelect } from './users.selects';
import type { NewUnverifiedUser } from './users.types';

@Injectable()
export class UsersRepository {
  constructor(private readonly prisma: PrismaService) {}

  findCredentialsByEmail(email: string, tx: Tx = this.prisma) {
    return tx.user.findUnique({
      where: { email },
      select: {
        id: true,
        role: true,
        status: true,
        emailVerifiedAt: true,
        passwordHash: true,
      },
    });
  }

  findAuthState(id: string, tx: Tx = this.prisma) {
    return tx.user.findUnique({
      where: { id },
      select: { id: true, role: true, status: true },
    });
  }

  findProfile(id: string, tx: Tx = this.prisma) {
    return tx.user.findUnique({ where: { id }, select: profileSelect });
  }

  createUnverified(data: NewUnverifiedUser, tx: Tx = this.prisma) {
    return tx.user.create({ data, select: { id: true } });
  }

  async replaceUnverified(data: NewUnverifiedUser, tx: Tx = this.prisma) {
    const { email, ...details } = data;
    const { count } = await tx.user.updateMany({
      where: { email, emailVerifiedAt: null },
      data: details,
    });
    return count === 1;
  }

  /** Conditional: returns false when the account was already verified. */
  async markVerified(id: string, at: Date, tx: Tx = this.prisma) {
    const { count } = await tx.user.updateMany({
      where: { id, emailVerifiedAt: null },
      data: { emailVerifiedAt: at },
    });
    return count === 1;
  }

  async setPasswordHash(
    id: string,
    passwordHash: string,
    tx: Tx = this.prisma,
  ) {
    await tx.user.update({ where: { id }, data: { passwordHash } });
  }

  updateDisplayName(id: string, displayName: string, tx: Tx = this.prisma) {
    return tx.user.update({
      where: { id },
      data: { displayName },
      select: profileSelect,
    });
  }
}
