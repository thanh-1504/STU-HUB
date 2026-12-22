import { Module } from '@nestjs/common';
import { ResourcesModule } from '../resources/resources.module';
import { SolutionsModule } from '../solutions/solutions.module';
import { ModResourcesController } from './mod-resources.controller';
import { ModerationRepository } from './moderation.repository';
import { ModerationService } from './moderation.service';
import { ModSolutionsController } from './mod-solutions.controller';
import { SolutionModerationService } from './solution-moderation.service';
import { SubmissionModule } from './submission.module';

@Module({
  imports: [SubmissionModule, ResourcesModule, SolutionsModule],
  controllers: [ModResourcesController, ModSolutionsController],
  providers: [
    ModerationService,
    SolutionModerationService,
    ModerationRepository,
  ],
})
export class ModerationModule {}
