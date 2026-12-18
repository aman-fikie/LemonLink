import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CallsModule } from '../calls/calls.module';
import { ConnectionsModule } from '../connections/connections.module';
import { MessagingModule } from '../messaging/messaging.module';
import { RealtimeGateway } from './realtime.gateway';

@Module({
  imports: [AuthModule, CallsModule, ConnectionsModule, MessagingModule],
  providers: [RealtimeGateway],
})
export class RealtimeModule {}
