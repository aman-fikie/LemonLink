import { Global, Module } from '@nestjs/common';
import { DatabaseService } from './database.service';
import { KafkaService } from './kafka.service';
import { RedisService } from './redis.service';

/**
 * Shared infrastructure clients. Global so feature modules can inject them
 * without importing this module everywhere.
 */
@Global()
@Module({
  providers: [DatabaseService, RedisService, KafkaService],
  exports: [DatabaseService, RedisService, KafkaService],
})
export class InfraModule {}
