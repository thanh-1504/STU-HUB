import type { Prisma } from '../../generated/prisma/client';

/** What repository methods accept: a transaction client, or PrismaService itself. */
export type Tx = Prisma.TransactionClient;
