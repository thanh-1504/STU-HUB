import { Module } from '@nestjs/common';
import { ResourcesModule } from '../resources/resources.module';
import { SolutionsModule } from '../solutions/solutions.module';
import { CommentsController } from './comments.controller';
import { CommentsRepository } from './comments.repository';
import { CommentsService } from './comments.service';

@Module({
  imports: [ResourcesModule, SolutionsModule],
  controllers: [CommentsController],
  providers: [CommentsService, CommentsRepository],
  exports: [CommentsService],
})
export class CommentsModule {}
