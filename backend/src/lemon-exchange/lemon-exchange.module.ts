import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ConnectionsModule } from '../connections/connections.module';
import { PostsModule } from '../posts/posts.module';
import { LemonExchangeController } from './lemon-exchange.controller';
import { LemonExchangeRepository } from './lemon-exchange.repository';
import { LemonExchangeService } from './lemon-exchange.service';

@Module({
  imports: [AuthModule, ConnectionsModule, PostsModule],
  controllers: [LemonExchangeController],
  providers: [LemonExchangeRepository, LemonExchangeService],
  exports: [LemonExchangeService],
})
export class LemonExchangeModule {}
