import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MediaModule } from '../media/media.module';
import { FeedCacheService } from './feed-cache.service';
import { PostsController } from './posts.controller';
import { PostsRepository } from './posts.repository';
import { PostsService } from './posts.service';

@Module({
  imports: [AuthModule, MediaModule],
  controllers: [PostsController],
  providers: [PostsRepository, PostsService, FeedCacheService],
  exports: [PostsService, PostsRepository, FeedCacheService],
})
export class PostsModule {}
