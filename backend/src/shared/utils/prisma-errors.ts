import { Prisma } from '../../generated/prisma/client';

/** Prisma's unique constraint error, e.g. the same file submitted twice at once. */
export function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}
