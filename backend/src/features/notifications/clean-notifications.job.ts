import { Injectable, type OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { JobsService } from '../../core/jobs/jobs.service';
import { CLEAN_NOTIFICATIONS_JOB } from './notifications.constants';
import { NotificationsService } from './notifications.service';

/** Daily at 04:00 Vietnam time. */
@Injectable()
export class CleanNotificationsJob implements OnModuleInit {
  constructor(
    private readonly jobs: JobsService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    this.jobs.register({
      name: CLEAN_NOTIFICATIONS_JOB,
      schema: z.object({}),
      policy: 'singleton',
      schedule: { cron: '0 4 * * *', tz: 'Asia/Ho_Chi_Minh' },
      handle: () => this.notifications.deleteOld(),
    });
  }
}
