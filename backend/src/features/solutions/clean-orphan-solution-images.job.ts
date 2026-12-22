import { Injectable, type OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { JobsService } from '../../core/jobs/jobs.service';
import { SolutionScanService } from './solution-scan.service';
import { CLEAN_ORPHAN_IMAGES_JOB } from './solutions.constants';

/** Daily at 03:30 Vietnam time: solution images in R2 without a row are deleted. */
@Injectable()
export class CleanOrphanSolutionImagesJob implements OnModuleInit {
  constructor(
    private readonly jobs: JobsService,
    private readonly scan: SolutionScanService,
  ) {}

  onModuleInit() {
    this.jobs.register({
      name: CLEAN_ORPHAN_IMAGES_JOB,
      schema: z.object({}),
      policy: 'singleton',
      expireInSeconds: 60 * 60,
      schedule: { cron: '30 3 * * *', tz: 'Asia/Ho_Chi_Minh' },
      handle: () => this.scan.cleanOrphanImages(),
    });
  }
}
