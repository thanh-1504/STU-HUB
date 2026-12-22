import type { ScanStatus } from '../../generated/prisma/enums';
import { EXCERPT_LENGTH } from './moderation.constants';

/** One status for a whole submission: the worst news first. */
export function overallScanStatus(statuses: ScanStatus[]): ScanStatus {
  if (statuses.includes('INFECTED')) return 'INFECTED';
  if (statuses.includes('PENDING')) return 'PENDING';
  return 'CLEAN';
}

/** The start of a solution on one line, for the queue. Counts whole characters. */
export function toExcerpt(contentMd: string): string {
  const chars = [...contentMd.replace(/\s+/g, ' ').trim()];
  return chars.length <= EXCERPT_LENGTH
    ? chars.join('')
    : `${chars.slice(0, EXCERPT_LENGTH).join('')}…`;
}
