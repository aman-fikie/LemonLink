import { validateEnv } from './env.validation';

const baseEnv = {
  DB_PASSWORD: 'test-password',
  JWT_ACCESS_SECRET: 'test_access_secret_at_least_32_characters',
};

describe('validateEnv', () => {
  it('applies local defaults for optional values', () => {
    const env = validateEnv({ ...baseEnv });

    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(3000);
    expect(env.DB_HOST).toBe('localhost');
    expect(env.DB_PORT).toBe(5432);
    expect(env.DB_POOL_MAX).toBe(10);
    expect(env.DB_SSL).toBe(false);
    expect(env.REDIS_PORT).toBe(6379);
    expect(env.CORS_ORIGINS).toBe('*');
    expect(env.MEDIA_DIR).toBe('uploads');
  });

  it('converts numeric and boolean strings', () => {
    const env = validateEnv({
      ...baseEnv,
      PORT: '4000',
      DB_PORT: '5433',
      DB_SSL: 'true',
      DB_SSL_REJECT_UNAUTHORIZED: 'false',
      DB_POOL_MAX: '20',
    });

    expect(env.PORT).toBe(4000);
    expect(env.DB_PORT).toBe(5433);
    expect(env.DB_SSL).toBe(true);
    expect(env.DB_SSL_REJECT_UNAUTHORIZED).toBe(false);
    expect(env.DB_POOL_MAX).toBe(20);
  });

  it('fails when DB_PASSWORD is missing', () => {
    expect(() => validateEnv({})).toThrow(/DB_PASSWORD/);
  });

  it('fails when DB_PASSWORD is empty', () => {
    expect(() => validateEnv({ DB_PASSWORD: '   ' })).toThrow(/DB_PASSWORD/);
  });

  it('fails when PORT is not an integer in range', () => {
    expect(() => validateEnv({ ...baseEnv, PORT: 'abc' })).toThrow(/PORT/);
    expect(() => validateEnv({ ...baseEnv, PORT: '70000' })).toThrow(/PORT/);
    expect(() => validateEnv({ ...baseEnv, PORT: '0' })).toThrow(/PORT/);
  });

  it('fails when NODE_ENV is unknown', () => {
    expect(() => validateEnv({ ...baseEnv, NODE_ENV: 'staging' })).toThrow(
      /NODE_ENV/,
    );
  });

  it('fails when a boolean value is not true or false', () => {
    expect(() => validateEnv({ ...baseEnv, DB_SSL: 'yes' })).toThrow(/DB_SSL/);
  });

  it('fails when DB_POOL_MAX is out of range', () => {
    expect(() => validateEnv({ ...baseEnv, DB_POOL_MAX: '0' })).toThrow(
      /DB_POOL_MAX/,
    );
  });

  it('fails when JWT_ACCESS_SECRET is missing or too short', () => {
    expect(() => validateEnv({ DB_PASSWORD: 'test-password' })).toThrow(
      /JWT_ACCESS_SECRET/,
    );
    expect(() =>
      validateEnv({
        ...baseEnv,
        JWT_ACCESS_SECRET: 'too-short',
      }),
    ).toThrow(/JWT_ACCESS_SECRET/);
  });

  it('validates JWT token lifetimes', () => {
    const env = validateEnv(baseEnv);
    expect(env.JWT_ACCESS_TTL_SECONDS).toBe(900);
    expect(env.JWT_REFRESH_TTL_SECONDS).toBe(2592000);

    expect(() =>
      validateEnv({ ...baseEnv, JWT_ACCESS_TTL_SECONDS: '10' }),
    ).toThrow(/JWT_ACCESS_TTL_SECONDS/);
    expect(() =>
      validateEnv({ ...baseEnv, JWT_REFRESH_TTL_SECONDS: 'abc' }),
    ).toThrow(/JWT_REFRESH_TTL_SECONDS/);
  });

  it('keeps REDIS_PASSWORD optional', () => {
    const env = validateEnv({ ...baseEnv });
    expect(env.REDIS_PASSWORD).toBeUndefined();

    const withPassword = validateEnv({ ...baseEnv, REDIS_PASSWORD: 'secret' });
    expect(withPassword.REDIS_PASSWORD).toBe('secret');
  });
});
