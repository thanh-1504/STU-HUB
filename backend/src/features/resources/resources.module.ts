import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module';
import { SubmissionModule } from '../moderation/submission.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { UploadModule } from '../upload/upload.module';
import { CleanOrphanFilesJob } from './clean-orphan-files.job';
import { ProcessResourceJob } from './process-resource.job';
import { PublicResourcesRepository } from './public-resources.repository';
import { PublicResourcesService } from './public-resources.service';
import { RecentViewsService } from './recent-views.service';
import { RecoverResourceScansJob } from './recover-resource-scans.job';
import { ResourceScanService } from './resource-scan.service';
import { ResourcesController } from './resources.controller';
import { ResourcesRepository } from './resources.repository';
import { ResourcesService } from './resources.service';

@Module({
  imports: [CatalogModule, UploadModule, SubmissionModule, NotificationsModule],
  controllers: [ResourcesController],
  providers: [
    ResourcesService,
    ResourcesRepository,
    PublicResourcesService,
    PublicResourcesRepository,
    RecentViewsService,
    ResourceScanService,
    ProcessResourceJob,
    RecoverResourceScansJob,
    CleanOrphanFilesJob,
  ],
  exports: [ResourcesService, PublicResourcesService],
})
export class ResourcesModule {}
