import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import {
  HealthReportDto,
  LivenessDto,
  ReadinessReportDto,
} from './dto/health.dto';
import { HealthService } from './health.service';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  /**
   * Readiness check for all dependencies: 200 when PostgreSQL, Redis, and
   * Kafka are reachable, 503 otherwise.
   */
  @Get()
  @ApiOperation({
    summary: 'Check all dependencies',
    description:
      'Returns 200 when PostgreSQL, Redis, and Kafka are reachable. Returns 503 with status "degraded" when any dependency is down. Raw driver errors are not exposed.',
  })
  @ApiOkResponse({ type: HealthReportDto })
  @ApiServiceUnavailableResponse({ type: HealthReportDto })
  async check(
    @Res({ passthrough: true }) res: Response,
  ): Promise<HealthReportDto> {
    const report = await this.healthService.check();
    res.status(
      report.status === 'ok' ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE,
    );
    return report;
  }

  /**
   * Liveness check: answers without touching any dependency, so Nginx and
   * Docker can verify that the process is alive.
   */
  @Get('live')
  @ApiOperation({
    summary: 'Liveness probe',
    description: 'Answers 200 without calling any dependency.',
  })
  @ApiOkResponse({ type: LivenessDto })
  live(): LivenessDto {
    return { status: 'ok', instance: process.env.INSTANCE_ID ?? 'unknown' };
  }

  /**
   * Readiness check for the database only. Use this before running migrations
   * or serving requests that need PostgreSQL.
   */
  @Get('ready')
  @ApiOperation({
    summary: 'Readiness probe (database)',
    description:
      'Returns 200 when PostgreSQL answers. Returns 503 with status "not_ready" otherwise.',
  })
  @ApiOkResponse({ type: ReadinessReportDto })
  @ApiServiceUnavailableResponse({ type: ReadinessReportDto })
  async ready(
    @Res({ passthrough: true }) res: Response,
  ): Promise<ReadinessReportDto> {
    const report = await this.healthService.readiness();
    res.status(
      report.status === 'ok' ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE,
    );
    return report;
  }
}
