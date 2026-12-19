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

export class ReplicaStatusDto {
  @ApiProperty({ example: 'walreceiver' })
  applicationName!: string;

  @ApiProperty({ example: '172.18.0.6' })
  clientAddr!: string;

  @ApiProperty({ example: 'streaming' })
  state!: string;

  @ApiProperty({ example: 'async' })
  syncState!: string;

  @ApiProperty({ example: 0, description: 'Bytes behind the primary WAL.' })
  lagBytes!: number;

  @ApiPropertyOptional({
    example: 0,
    nullable: true,
    description: 'Replay lag in milliseconds, or null when idle.',
  })
  replayLagMs?: number | null;
}

export class ReplicationReportDto {
  @ApiProperty({ enum: ['ok', 'degraded'] })
  status!: 'ok' | 'degraded';

  @ApiProperty({ example: 'backend-1' })
  instance!: string;

  @ApiProperty({ example: '2026-12-19T18:00:00.000Z' })
  timestamp!: string;

  @ApiProperty({ example: 1, description: 'Replicas in streaming state.' })
  streamingReplicas!: number;

  @ApiProperty({
    example: 0,
    description: 'Largest lag across replicas in bytes.',
  })
  maxLagBytes!: number;

  @ApiProperty({
    example: 16777216,
    description: 'Lag limit in bytes for ok status.',
  })
  maxAllowedLagBytes!: number;

  @ApiProperty({ type: [ReplicaStatusDto] })
  replicas!: ReplicaStatusDto[];

  @ApiPropertyOptional({
    example: 'NO_STREAMING_REPLICA',
    description:
      'Stable code when degraded: NO_STREAMING_REPLICA, REPLICATION_LAGGING, or DATABASE_UNREACHABLE.',
  })
  code?: string;
}
