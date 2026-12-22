import { Prisma } from '../../generated/prisma/client';

const VIETNAM_OFFSET_MS = 7 * 60 * 60 * 1000;

/** The current year in Vietnam, the latest academic year a resource may have. */
export function currentVietnamYear(now: Date = new Date()): number {
  return new Date(now.getTime() + VIETNAM_OFFSET_MS).getUTCFullYear();
}

/** Prisma's unique constraint error, e.g. the same file submitted twice at once. */
export function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}
