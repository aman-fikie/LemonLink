import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ConnectionsModule } from '../connections/connections.module';
import { MessagingModule } from '../messaging/messaging.module';
import { PostsModule } from '../posts/posts.module';
import { LemonExchangeController } from './lemon-exchange.controller';
import { LemonExchangeRepository } from './lemon-exchange.repository';
import { LemonExchangeService } from './lemon-exchange.service';

@Module({
  imports: [AuthModule, ConnectionsModule, MessagingModule, PostsModule],
  controllers: [LemonExchangeController],
  providers: [LemonExchangeRepository, LemonExchangeService],
  exports: [LemonExchangeService],
})
export class LemonExchangeModule {}
