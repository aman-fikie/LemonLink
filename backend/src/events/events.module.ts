import { Global, Module } from '@nestjs/common';
import { OutboxService } from './outbox.service';

/**
 * Shared async-event helpers. The outbox writer is global so feature modules
 * can record events inside their own database transactions.
 */
@Global()
@Module({
  providers: [OutboxService],
  exports: [OutboxService],
})
export class EventsModule {}
