import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import type { Response } from 'express';
import { HealthReport, HealthService } from './health.service';

@Controller('health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  /**
   * Readiness check: 200 when PostgreSQL, Redis, and Kafka are reachable,
   * 503 otherwise. The body lists each dependency and its latency.
   */
  @Get()
  async check(
    @Res({ passthrough: true }) res: Response,
  ): Promise<HealthReport> {
    const report = await this.healthService.check();
    res.status(
      report.status === 'ok' ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE,
    );
    return report;
  }

  /**
   * Liveness check: answers without touching any dependency, so Nginx can
   * verify that the process is alive.
   */
  @Get('live')
  live(): { status: string; instance: string } {
    return { status: 'ok', instance: process.env.INSTANCE_ID ?? 'unknown' };
  }
}
