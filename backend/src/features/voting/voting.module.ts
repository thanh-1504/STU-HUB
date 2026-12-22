import { Module } from '@nestjs/common';
import { ResourcesModule } from '../resources/resources.module';
import { SolutionsModule } from '../solutions/solutions.module';
import { RatingController } from './rating.controller';
import { RatingRepository } from './rating.repository';
import { RatingService } from './rating.service';
import { VotingController } from './voting.controller';
import { VotingRepository } from './voting.repository';
import { VotingService } from './voting.service';

@Module({
  imports: [ResourcesModule, SolutionsModule],
  controllers: [VotingController, RatingController],
  providers: [VotingService, VotingRepository, RatingService, RatingRepository],
})
export class VotingModule {}
