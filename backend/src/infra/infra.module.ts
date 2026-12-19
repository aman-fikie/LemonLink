import { Global, Module } from '@nestjs/common';
import { RateLimitService } from '../common/rate-limit.service';
import { DatabaseService } from './database.service';
import { KafkaService } from './kafka.service';
import { RedisService } from './redis.service';

/**
 * Shared infrastructure clients. Global so feature modules can inject them
 * without importing this module everywhere.
 */
@Global()
@Module({
  providers: [DatabaseService, RedisService, KafkaService, RateLimitService],
  exports: [DatabaseService, RedisService, KafkaService, RateLimitService],
})
export class InfraModule {}
