import { Module } from '@nestjs/common';
import { OrphanCleanerService } from './orphan-cleaner.service';
import { UploadController } from './upload.controller';
import { UploadService } from './upload.service';

@Module({
  controllers: [UploadController],
  providers: [UploadService, OrphanCleanerService],
  exports: [UploadService, OrphanCleanerService],
})
export class UploadModule {}
