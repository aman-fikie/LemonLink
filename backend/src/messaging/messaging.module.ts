import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ConnectionsModule } from '../connections/connections.module';
import { MessagingController } from './messaging.controller';
import { MessagingRepository } from './messaging.repository';
import { MessagingService } from './messaging.service';

@Module({
  imports: [AuthModule, ConnectionsModule],
  controllers: [MessagingController],
  providers: [MessagingRepository, MessagingService],
  exports: [MessagingService, MessagingRepository],
})
export class MessagingModule {}
