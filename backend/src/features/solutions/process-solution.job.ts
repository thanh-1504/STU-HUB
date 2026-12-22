import { Injectable, type OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { JobsService } from '../../core/jobs/jobs.service';
import { SolutionScanService } from './solution-scan.service';
import { PROCESS_SOLUTION_JOB } from './solutions.constants';

/** Virus scan of the images after a new or edited solution (the risk score joins in phase 6). */
@Injectable()
export class ProcessSolutionJob implements OnModuleInit {
  constructor(
    private readonly jobs: JobsService,
    private readonly scan: SolutionScanService,
  ) {}

  onModuleInit() {
    this.jobs.register({
      name: PROCESS_SOLUTION_JOB,
      schema: z.object({ solutionId: z.uuid() }),
      // At most one queued job per solution (singletonKey = solutionId).
      policy: 'stately',
      retryLimit: 5,
      retryDelaySeconds: 30,
      retryBackoff: true,
      expireInSeconds: 30 * 60,
      handle: ({ solutionId }) => this.scan.processSolution(solutionId),
    });
  }
}
