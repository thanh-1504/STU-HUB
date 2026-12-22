import { Module } from '@nestjs/common';
import { CommentsModule } from '../comments/comments.module';
import { ResourcesModule } from '../resources/resources.module';
import { SolutionsModule } from '../solutions/solutions.module';
import { ModReportsController } from './mod-reports.controller';
import { ReportsController } from './reports.controller';
import { ReportsRepository } from './reports.repository';
import { ReportsService } from './reports.service';

@Module({
  imports: [ResourcesModule, SolutionsModule, CommentsModule],
  controllers: [ReportsController, ModReportsController],
  providers: [ReportsService, ReportsRepository],
})
export class ReportsModule {}
