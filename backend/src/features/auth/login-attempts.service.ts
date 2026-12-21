import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { LOGIN_FAILURE_WINDOW_MS, LOGIN_MAX_FAILURES } from './auth.constants';
import type { Entry } from './auth.types';

/**
 * Counts wrong passwords per email, in the memory of this Node.js process.
 * A restart resets the counts, and two server processes would count separately;
 * move this to Redis or a table before running more than one process.
 * Keys are SHA-256 digests, so no email sits in memory in clear text.
 */
@Injectable()
export class LoginAttemptsService implements OnModuleDestroy {
  private readonly entries = new Map<string, Entry>();
  private readonly sweeper = setInterval(() => this.sweep(), 60_000).unref();

  /**
   * Counts this attempt as a failure before the password is checked, so parallel
   * requests cannot all pass the limit. Returns the seconds until sign-in is allowed
   * again (nothing counted), or 0 when this attempt may go ahead.
   * Synchronous on purpose: no other request runs between the check and the count.
   * A right password calls clear() afterwards.
   */
  reserve(email: string, now = Date.now()): number {
    const key = this.key(email);
    const entry = this.entries.get(key);
    if (!entry || entry.resetAt <= now) {
      this.entries.set(key, {
        failures: 1,
        resetAt: now + LOGIN_FAILURE_WINDOW_MS,
      });
      return 0;
    }
    if (entry.failures >= LOGIN_MAX_FAILURES) {
      return Math.ceil((entry.resetAt - now) / 1000);
    }
    entry.failures += 1;
    return 0;
  }

  clear(email: string): void {
    this.entries.delete(this.key(email));
  }

  onModuleDestroy() {
    clearInterval(this.sweeper);
  }

  private sweep(now = Date.now()) {
    for (const [key, entry] of this.entries) {
      if (entry.resetAt <= now) this.entries.delete(key);
    }
  }

  private key(email: string) {
    return createHash('sha256').update(email).digest('hex');
  }
}
