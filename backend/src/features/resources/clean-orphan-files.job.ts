import { Injectable, type OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { JobsService } from '../../core/jobs/jobs.service';
import { CLEAN_ORPHANS_JOB } from './resources.constants';
import { ResourceScanService } from './resource-scan.service';

/** Daily at 03:00 Vietnam time: R2 objects that no file row points to are deleted. */
@Injectable()
export class CleanOrphanFilesJob implements OnModuleInit {
  constructor(
    private readonly jobs: JobsService,
    private readonly scan: ResourceScanService,
  ) {}

  onModuleInit() {
    this.jobs.register({
      name: CLEAN_ORPHANS_JOB,
      schema: z.object({}),
      policy: 'singleton',
      expireInSeconds: 60 * 60,
      schedule: { cron: '0 3 * * *', tz: 'Asia/Ho_Chi_Minh' },
      handle: () => this.scan.cleanOrphanFiles(),
    });
  }
}
