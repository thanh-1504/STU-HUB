import { Injectable, type OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { JobsService } from '../../core/jobs/jobs.service';
import { RECOVER_SCANS_JOB } from './resources.constants';
import { ResourceScanService } from './resource-scan.service';

/** Every 10 minutes: files still waiting for a scan get their job again. */
@Injectable()
export class RecoverResourceScansJob implements OnModuleInit {
  constructor(
    private readonly jobs: JobsService,
    private readonly scan: ResourceScanService,
  ) {}

  onModuleInit() {
    this.jobs.register({
      name: RECOVER_SCANS_JOB,
      schema: z.object({}),
      policy: 'singleton',
      schedule: { cron: '*/10 * * * *', tz: 'Asia/Ho_Chi_Minh' },
      handle: () => this.scan.recoverScans(),
    });
  }
}
