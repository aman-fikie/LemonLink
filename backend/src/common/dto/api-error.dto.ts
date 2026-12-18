import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/**
 * Error response shape for every endpoint. Documented in Swagger and
 * produced by ApiExceptionFilter.
 */
export class ApiErrorDto {
  @ApiProperty({ example: 404 })
  statusCode!: number;

  @ApiProperty({
    example: 'NOT_FOUND',
    description: 'Stable error code the client can localize.',
  })
  code!: string;

  @ApiProperty({ example: 'Cannot GET /api/v1/missing' })
  message!: string;

  @ApiPropertyOptional({
    type: [String],
    example: ['name should not be empty'],
    description: 'Field errors for 400 VALIDATION_ERROR responses.',
  })
  details?: string[];

  @ApiProperty({ example: '/api/v1/health' })
  path!: string;

  @ApiPropertyOptional({
    example: '5f0c2c1e-6f0a-4c1e-9a4e-2f0f1b9c8d77',
  })
  requestId?: string;

  @ApiProperty({ example: '2026-12-16T12:00:00.000Z' })
  timestamp!: string;
}
