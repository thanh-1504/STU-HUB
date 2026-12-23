import { Module } from '@nestjs/common';
import { ResourcesModule } from '../resources/resources.module';
import { SavedController } from './saved.controller';
import { SavedRepository } from './saved.repository';
import { SavedService } from './saved.service';

@Module({
  imports: [ResourcesModule],
  controllers: [SavedController],
  providers: [SavedService, SavedRepository],
})
export class SavedModule {}
