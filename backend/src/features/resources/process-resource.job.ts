import { Injectable, type OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { JobsService } from '../../core/jobs/jobs.service';
import { PROCESS_RESOURCE_JOB } from './resources.constants';
import { ResourceScanService } from './resource-scan.service';

/** Virus scan after a submission (OCR and the risk score join in phase 6). */
@Injectable()
export class ProcessResourceJob implements OnModuleInit {
  constructor(
    private readonly jobs: JobsService,
    private readonly scan: ResourceScanService,
  ) {}

  onModuleInit() {
    this.jobs.register({
      name: PROCESS_RESOURCE_JOB,
      schema: z.object({ resourceId: z.uuid() }),
      // At most one queued job per resource (singletonKey = resourceId).
      policy: 'stately',
      retryLimit: 5,
      retryDelaySeconds: 30,
      retryBackoff: true,
      expireInSeconds: 30 * 60,
      handle: ({ resourceId }) => this.scan.processResource(resourceId),
    });
  }
}
