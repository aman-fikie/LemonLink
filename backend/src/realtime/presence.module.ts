import { Global, Module } from '@nestjs/common';
import { PresenceService } from './presence.service';

/** Shared Redis presence available to messaging and the realtime gateway. */
@Global()
@Module({
  providers: [PresenceService],
  exports: [PresenceService],
})
export class PresenceModule {}
