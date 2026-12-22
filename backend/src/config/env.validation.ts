import { plainToInstance, Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  validateSync,
} from 'class-validator';

/**
 * Reads common boolean forms from environment strings. Without this,
 * Boolean('false') would be true.
 */
function toBoolean({ value }: { value: unknown }): unknown {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true' || normalized === '1') {
      return true;
    }
    if (normalized === 'false' || normalized === '0') {
      return false;
    }
  }
  return value;
}

/**
 * Validated environment. Every value is checked at startup; the process fails
 * fast with a clear message when a value is missing or invalid.
 *
 * Local development defaults are for non-secret values only. DB_PASSWORD has
 * no default and must be provided by the environment or backend/.env.
 */
export class EnvironmentVariables {
  @IsIn(['development', 'test', 'production'])
  NODE_ENV: string = 'development';

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && value.trim() !== '' ? Number(value) : value,
  )
  @IsInt()
  @Min(1)
  @Max(65535)
  PORT: number = 3000;

  @IsString()
  @IsNotEmpty()
  INSTANCE_ID: string = 'local-dev';

  @IsString()
  @IsNotEmpty()
  DB_HOST: string = 'localhost';

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && value.trim() !== '' ? Number(value) : value,
  )
  @IsInt()
  @Min(1)
  @Max(65535)
  DB_PORT: number = 5432;

  @IsString()
  @IsNotEmpty()
  DB_USER: string = 'lemonlink';

  @IsString()
  @IsNotEmpty()
  @Matches(/\S/, { message: 'DB_PASSWORD must not be blank' })
  DB_PASSWORD!: string;

  @IsString()
  @IsNotEmpty()
  DB_NAME: string = 'lemonlink';

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && value.trim() !== '' ? Number(value) : value,
  )
  @IsInt()
  @Min(1)
  @Max(100)
  DB_POOL_MAX: number = 10;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && value.trim() !== '' ? Number(value) : value,
  )
  @IsInt()
  @Min(100)
  @Max(60000)
  DB_CONNECTION_TIMEOUT_MS: number = 2000;

  @Transform(toBoolean)
  @IsBoolean()
  DB_SSL: boolean = false;

  @Transform(toBoolean)
  @IsBoolean()
  DB_SSL_REJECT_UNAUTHORIZED: boolean = true;

  @IsString()
  @IsNotEmpty()
  REDIS_HOST: string = 'localhost';

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && value.trim() !== '' ? Number(value) : value,
  )
  @IsInt()
  @Min(1)
  @Max(65535)
  REDIS_PORT: number = 6379;

  @IsOptional()
  @IsString()
  REDIS_PASSWORD?: string;

  @IsString()
  @IsNotEmpty()
  KAFKA_BROKERS: string = 'localhost:9092';

  @IsString()
  @IsNotEmpty()
  KAFKA_CLIENT_ID: string = 'lemonlink-api';

  @IsString()
  @IsNotEmpty()
  CORS_ORIGINS: string = '*';

  /** Signing secret for access JWTs (HS256). No default; at least 32 chars. */
  @IsString()
  @Matches(/\S/, { message: 'JWT_ACCESS_SECRET must not be blank' })
  @MinLength(32, {
    message: 'JWT_ACCESS_SECRET must be at least 32 characters',
  })
  @MaxLength(512)
  JWT_ACCESS_SECRET!: string;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && value.trim() !== '' ? Number(value) : value,
  )
  @IsInt()
  @Min(60)
  @Max(86400)
  JWT_ACCESS_TTL_SECONDS: number = 900;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && value.trim() !== '' ? Number(value) : value,
  )
  @IsInt()
  @Min(300)
  @Max(31536000)
  JWT_REFRESH_TTL_SECONDS: number = 2592000;

  /** Directory for uploaded profile images (shared volume in Compose). */
  @IsString()
  @IsNotEmpty()
  MEDIA_DIR: string = 'uploads';

  /** Optional STUN host returned to WebRTC clients. */
  @IsOptional()
  @IsString()
  STUN_HOST?: string;

  /** STUN port paired with STUN_HOST. */
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && value.trim() !== '' ? Number(value) : value,
  )
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(65535)
  STUN_PORT?: number;

  /** Public/reachable TURN host returned to WebRTC clients. */
  @IsOptional()
  @IsString()
  TURN_HOST?: string;

  /** TURN listening port. */
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && value.trim() !== '' ? Number(value) : value,
  )
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(65535)
  TURN_PORT?: number;

  /** Shared coturn static-auth-secret used to sign short-lived credentials. */
  @IsOptional()
  @IsString()
  TURN_SECRET?: string;

  /** Lifetime of generated TURN credentials in seconds. */
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && value.trim() !== '' ? Number(value) : value,
  )
  @IsOptional()
  @IsInt()
  @Min(300)
  @Max(86400)
  TURN_CREDENTIAL_TTL_SECONDS?: number;

  /** Optional APNs provider settings for iOS push (no Firebase). */
  @IsOptional()
  @IsString()
  APNS_KEY_ID?: string;

  @IsOptional()
  @IsString()
  APNS_TEAM_ID?: string;

  @IsOptional()
  @IsString()
  APNS_BUNDLE_ID?: string;

  @IsOptional()
  @IsString()
  APNS_PRIVATE_KEY?: string;

  @Transform(toBoolean)
  @IsOptional()
  @IsBoolean()
  APNS_PRODUCTION?: boolean;

  @IsOptional()
  @IsString()
  OUTBOX_POLL_INTERVAL_MS?: string;

  @IsOptional()
  @IsString()
  PUSH_RETRY_INTERVAL_MS?: string;

  @IsOptional()
  @IsString()
  NOTIFICATIONS_WORKERS_ENABLED?: string;
}

function formatErrors(errors: ReturnType<typeof validateSync>): string[] {
  return errors.flatMap((error) => {
    const messages = error.constraints ? Object.values(error.constraints) : [];
    const childMessages = error.children?.length
      ? formatErrors(error.children)
      : [];
    return [...messages, ...childMessages];
  });
}

/**
 * Validate function passed to ConfigModule.forRoot({ validate }).
 * Throws when any variable is invalid so the application does not start with a
 * broken configuration.
 */
export function validateEnv(
  config: Record<string, unknown>,
): EnvironmentVariables {
  const validated = plainToInstance(EnvironmentVariables, config);
  const errors = validateSync(validated, {
    skipMissingProperties: false,
    whitelist: false,
  });

  if (errors.length > 0) {
    const details = formatErrors(errors);
    throw new Error(
      `Invalid environment configuration:\n- ${details.join('\n- ')}`,
    );
  }

  return validated;
}
