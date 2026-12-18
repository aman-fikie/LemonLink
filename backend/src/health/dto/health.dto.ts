import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export type CheckStatus = 'up' | 'down';

export class CheckResultDto {
  @ApiProperty({ enum: ['up', 'down'] })
  status!: CheckStatus;

  @ApiProperty({ example: 3 })
  latencyMs!: number;

  @ApiPropertyOptional({
    example: 'DATABASE_UNREACHABLE',
    description: 'Stable code when the check is down. No raw error text.',
  })
  code?: string;
}

export class HealthChecksDto {
  @ApiProperty({ type: CheckResultDto })
  database!: CheckResultDto;

  @ApiProperty({ type: CheckResultDto })
  redis!: CheckResultDto;

  @ApiProperty({ type: CheckResultDto })
  kafka!: CheckResultDto;
}

export class HealthReportDto {
  @ApiProperty({ enum: ['ok', 'degraded'] })
  status!: 'ok' | 'degraded';

  @ApiProperty({ example: 'backend-1' })
  instance!: string;

  @ApiProperty({ example: '2026-12-16T12:00:00.000Z' })
  timestamp!: string;

  @ApiProperty({ example: 42 })
  uptimeSeconds!: number;

  @ApiProperty({ type: HealthChecksDto })
  checks!: HealthChecksDto;
}

export class ReadinessChecksDto {
  @ApiProperty({ type: CheckResultDto })
  database!: CheckResultDto;
}

export class ReadinessReportDto {
  @ApiProperty({ enum: ['ok', 'not_ready'] })
  status!: 'ok' | 'not_ready';

  @ApiProperty({ example: 'backend-1' })
  instance!: string;

  @ApiProperty({ example: '2026-12-16T12:00:00.000Z' })
  timestamp!: string;

  @ApiProperty({ type: ReadinessChecksDto })
  checks!: ReadinessChecksDto;
}

export class LivenessDto {
  @ApiProperty({ example: 'ok' })
  status!: 'ok';

  @ApiProperty({ example: 'backend-1' })
  instance!: string;
}
