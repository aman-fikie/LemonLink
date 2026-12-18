import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MediaModule } from '../media/media.module';
import { StoriesCleanupService } from './stories-cleanup.service';
import { StoriesController } from './stories.controller';
import { StoriesRepository } from './stories.repository';
import { StoriesService } from './stories.service';
import { StoryCacheService } from './story-cache.service';

@Module({
  imports: [AuthModule, MediaModule],
  controllers: [StoriesController],
  providers: [
    StoriesRepository,
    StoriesService,
    StoryCacheService,
    StoriesCleanupService,
  ],
  exports: [StoriesService, StoriesRepository, StoryCacheService],
})
export class StoriesModule {}
