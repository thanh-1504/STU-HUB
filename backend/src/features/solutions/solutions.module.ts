import { Module } from '@nestjs/common';
import { SubmissionModule } from '../moderation/submission.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ResourcesModule } from '../resources/resources.module';
import { UploadModule } from '../upload/upload.module';
import { CleanOrphanSolutionImagesJob } from './clean-orphan-solution-images.job';
import { ProcessSolutionJob } from './process-solution.job';
import { RecoverSolutionScansJob } from './recover-solution-scans.job';
import { SolutionEditLimitService } from './solution-edit-limit.service';
import { SolutionImageLinksService } from './solution-image-links.service';
import { SolutionImagesRepository } from './solution-images.repository';
import { SolutionNotifierService } from './solution-notifier.service';
import { SolutionScanService } from './solution-scan.service';
import { SolutionsController } from './solutions.controller';
import { SolutionsRepository } from './solutions.repository';
import { SolutionsService } from './solutions.service';

@Module({
  imports: [
    ResourcesModule,
    SubmissionModule,
    UploadModule,
    NotificationsModule,
  ],
  controllers: [SolutionsController],
  providers: [
    SolutionsService,
    SolutionsRepository,
    SolutionImagesRepository,
    SolutionImageLinksService,
    SolutionEditLimitService,
    SolutionScanService,
    SolutionNotifierService,
    ProcessSolutionJob,
    RecoverSolutionScansJob,
    CleanOrphanSolutionImagesJob,
  ],
  exports: [SolutionsService],
})
export class SolutionsModule {}
