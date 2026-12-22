import { Module } from '@nestjs/common';
import { ResourcesModule } from '../resources/resources.module';
import { SolutionsModule } from '../solutions/solutions.module';
import { VotingController } from './voting.controller';
import { VotingRepository } from './voting.repository';
import { VotingService } from './voting.service';

@Module({
  imports: [ResourcesModule, SolutionsModule],
  controllers: [VotingController],
  providers: [VotingService, VotingRepository],
})
export class VotingModule {}
