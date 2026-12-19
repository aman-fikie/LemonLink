import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CallsModule } from '../calls/calls.module';
import { ConnectionsModule } from '../connections/connections.module';
import { LemonExchangeModule } from '../lemon-exchange/lemon-exchange.module';
import { MessagingModule } from '../messaging/messaging.module';
import { PostsModule } from '../posts/posts.module';
import { StoriesModule } from '../stories/stories.module';
import { BlocksController } from './blocks.controller';
import { BlocksService } from './blocks.service';
import { ModerationController } from './moderation.controller';
import { ModerationRepository } from './moderation.repository';
import { ModerationService } from './moderation.service';
import { ReportsController } from './reports.controller';

@Module({
  imports: [
    AuthModule,
    ConnectionsModule,
    LemonExchangeModule,
    CallsModule,
    PostsModule,
    StoriesModule,
    MessagingModule,
  ],
  controllers: [BlocksController, ReportsController, ModerationController],
  providers: [ModerationRepository, BlocksService, ModerationService],
  exports: [ModerationService, BlocksService, ModerationRepository],
})
export class ModerationModule {}
