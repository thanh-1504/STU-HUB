import { Injectable, type OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { JobsService } from '../../core/jobs/jobs.service';
import { SolutionScanService } from './solution-scan.service';
import { RECOVER_SOLUTION_SCANS_JOB } from './solutions.constants';

/** Every 10 minutes: images still waiting for a scan get their job again. */
@Injectable()
export class RecoverSolutionScansJob implements OnModuleInit {
  constructor(
    private readonly jobs: JobsService,
    private readonly scan: SolutionScanService,
  ) {}

  onModuleInit() {
    this.jobs.register({
      name: RECOVER_SOLUTION_SCANS_JOB,
      schema: z.object({}),
      policy: 'singleton',
      schedule: { cron: '*/10 * * * *', tz: 'Asia/Ho_Chi_Minh' },
      handle: () => this.scan.recoverScans(),
    });
  }
}
