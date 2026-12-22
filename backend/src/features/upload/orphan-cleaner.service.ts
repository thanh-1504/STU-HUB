import { Injectable, Logger } from '@nestjs/common';
import { StorageService } from '../../core/storage/storage.service';
import {
  ORPHAN_ALARM_MIN,
  ORPHAN_CHECK_BATCH,
  ORPHAN_DELETE_LIMIT,
  ORPHAN_LIST_LIMIT,
  ORPHAN_MIN_AGE_MS,
} from './upload.constants';

/** The daily R2 clean-up; the feature that owns the rows says which keys it knows. */
@Injectable()
export class OrphanCleanerService {
  private readonly logger = new Logger(OrphanCleanerService.name);

  constructor(private readonly storage: StorageService) {}

  /**
   * Deletes R2 objects under `prefix` that no row points to: copies kept after an unknown
   * commit result, or left by a failed delete. Young objects may belong to a submission in
   * progress, so they stay.
   */
  async clean(
    prefix: string,
    findKnownKeys: (keys: string[]) => Promise<Set<string>>,
  ): Promise<void> {
    const before = Date.now() - ORPHAN_MIN_AGE_MS;
    const listed = await this.storage.list(prefix, ORPHAN_LIST_LIMIT);
    const old = listed
      .filter((object) => object.lastModified.getTime() < before)
      .map((object) => object.key);
    const orphans: string[] = [];
    for (let i = 0; i < old.length; i += ORPHAN_CHECK_BATCH) {
      const batch = old.slice(i, i + ORPHAN_CHECK_BATCH);
      const known = await findKnownKeys(batch);
      orphans.push(...batch.filter((key) => !known.has(key)));
    }
    if (orphans.length > ORPHAN_ALARM_MIN && orphans.length > old.length / 2) {
      // An empty or wrong database would make every file look like an orphan.
      this.logger.error(
        `orphan clean-up refused prefix=${prefix}: ${orphans.length} of ${old.length} objects have no row; is this bucket shared?`,
      );
      return;
    }
    const toDelete = orphans.slice(0, ORPHAN_DELETE_LIMIT);
    if (toDelete.length === 0) return;
    await this.storage.delete(toDelete);
    this.logger.log(
      `orphan objects deleted prefix=${prefix} count=${toDelete.length}`,
    );
  }
}
