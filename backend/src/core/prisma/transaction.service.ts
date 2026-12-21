import { Injectable } from '@nestjs/common';
import { PrismaService } from './prisma.service';
import type { Tx } from './prisma.types';

/**
 * Lets a service combine several repositories in one transaction.
 * Never make a network call (Gemini, R2, mail) inside `work`.
 */
@Injectable()
export class TransactionService {
  constructor(private readonly prisma: PrismaService) {}

  run<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(work);
  }
}
