import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ConnectionsModule } from '../connections/connections.module';
import { MessagingModule } from '../messaging/messaging.module';
import { CallsController } from './calls.controller';
import { CallsRepository } from './calls.repository';
import { CallsService } from './calls.service';

@Module({
  imports: [AuthModule, ConnectionsModule, MessagingModule],
  controllers: [CallsController],
  providers: [CallsRepository, CallsService],
  exports: [CallsService, CallsRepository],
})
export class CallsModule {}
