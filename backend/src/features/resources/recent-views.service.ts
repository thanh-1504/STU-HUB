import { Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { startOfVietnamDay } from '../../shared/utils/vietnam-day';
import { MAX_RECENT_VIEWS } from './resources.constants';
import type { Viewer } from './resources.types';

/**
 * Remembers who viewed which resource today, in the memory of this Node.js process:
 * a restart forgets it, and two processes would count separately.
 * Keys are digests with a random salt that never leaves the process and changes every
 * day, so no IP address is kept in clear text or can be found again later.
 */
@Injectable()
export class RecentViewsService {
  private readonly seen = new Set<string>();
  private salt = randomBytes(32);
  private day = 0;

  /**
   * True when this is the viewer's first view of the resource today.
   * Synchronous on purpose: parallel requests cannot both be the first.
   */
  reserve(resourceId: string, viewer: Viewer, now = new Date()): boolean {
    this.startNewDay(now);
    const key = this.key(resourceId, viewer);
    if (this.seen.has(key)) return false;
    if (this.seen.size >= MAX_RECENT_VIEWS) {
      const [oldest] = this.seen;
      this.seen.delete(oldest);
    }
    this.seen.add(key);
    return true;
  }

  /** Call when the view could not be counted after all. */
  release(resourceId: string, viewer: Viewer): void {
    this.seen.delete(this.key(resourceId, viewer));
  }

  private startNewDay(now: Date) {
    const day = startOfVietnamDay(now).getTime();
    if (day === this.day) return;
    this.day = day;
    this.salt = randomBytes(32);
    this.seen.clear();
  }

  private key(resourceId: string, { ip, userAgent }: Viewer) {
    return createHash('sha256')
      .update(this.salt)
      .update(JSON.stringify([resourceId.toLowerCase(), ip, userAgent]))
      .digest('base64');
  }
}
