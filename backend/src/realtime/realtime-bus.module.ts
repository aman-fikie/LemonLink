import { Global, Module } from '@nestjs/common';
import { RealtimeBus } from './realtime.bus';

/** Global so Messaging can publish and the gateway can subscribe. */
@Global()
@Module({
  providers: [RealtimeBus],
  exports: [RealtimeBus],
})
export class RealtimeBusModule {}
