import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Pool } from 'pg';
import { DatabaseService } from './database.service';

const mockPool = {
  query: jest.fn(),
  on: jest.fn(),
  end: jest.fn(),
  connect: jest.fn(),
};

jest.mock('pg', () => ({ Pool: jest.fn(() => mockPool) }));

function mockConfig(overrides: Record<string, unknown> = {}): ConfigService {
  const values: Record<string, unknown> = {
    DB_HOST: 'db.internal',
    DB_PORT: 5433,
    DB_USER: 'lemonlink_user',
    DB_PASSWORD: 'secret-password',
    DB_NAME: 'lemonlink_test',
    DB_POOL_MAX: 5,
    DB_CONNECTION_TIMEOUT_MS: 1500,
    DB_SSL: false,
    DB_SSL_REJECT_UNAUTHORIZED: true,
    ...overrides,
  };
  return {
    get: jest.fn((key: string) => values[key]),
  } as unknown as ConfigService;
}

describe('DatabaseService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('builds the pool from validated configuration', () => {
    mockPool.query.mockResolvedValue({ rows: [] });
    new DatabaseService(mockConfig());

    expect(Pool).toHaveBeenCalledWith(
      expect.objectContaining({
        host: 'db.internal',
        port: 5433,
        user: 'lemonlink_user',
        password: 'secret-password',
        database: 'lemonlink_test',
        max: 5,
        connectionTimeoutMillis: 1500,
        ssl: undefined,
      }),
    );
    expect(mockPool.on).toHaveBeenCalledWith('error', expect.any(Function));
  });

  it('enables SSL options when DB_SSL is true', () => {
    new DatabaseService(
      mockConfig({ DB_SSL: true, DB_SSL_REJECT_UNAUTHORIZED: false }),
    );

    expect(Pool).toHaveBeenCalledWith(
      expect.objectContaining({ ssl: { rejectUnauthorized: false } }),
    );
  });

  it('pings PostgreSQL', async () => {
    mockPool.query.mockResolvedValue({ rows: [{ '?column?': 1 }] });
    const service = new DatabaseService(mockConfig());

    await service.ping();

    expect(mockPool.query).toHaveBeenCalledWith('SELECT 1');
  });

  it('propagates a ping failure so health checks can report it', async () => {
    mockPool.query.mockRejectedValue(new Error('connection refused'));
    const service = new DatabaseService(mockConfig());

    await expect(service.ping()).rejects.toThrow('connection refused');
  });

  it('logs a warning and still starts when PostgreSQL is down', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    mockPool.query.mockRejectedValue(new Error('connection refused'));
    const service = new DatabaseService(mockConfig());

    await expect(service.onModuleInit()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('PostgreSQL is not reachable'),
    );
    warn.mockRestore();
  });

  it('commits a successful transaction and releases the client', async () => {
    const client = {
      query: jest.fn().mockResolvedValue({ rows: [] }),
      release: jest.fn(),
    };
    mockPool.connect.mockResolvedValue(client);
    const service = new DatabaseService(mockConfig());

    const result = await service.withTransaction(async () => 'done');

    expect(result).toBe('done');
    expect(client.query.mock.calls.map((call) => call[0])).toEqual([
      'BEGIN',
      'COMMIT',
    ]);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('rolls back a failed transaction and releases the client', async () => {
    const client = {
      query: jest.fn().mockResolvedValue({ rows: [] }),
      release: jest.fn(),
    };
    mockPool.connect.mockResolvedValue(client);
    const service = new DatabaseService(mockConfig());

    await expect(
      service.withTransaction(async () => {
        throw new Error('constraint violated');
      }),
    ).rejects.toThrow('constraint violated');

    expect(client.query.mock.calls.map((call) => call[0])).toEqual([
      'BEGIN',
      'ROLLBACK',
    ]);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('closes the pool on shutdown', async () => {
    const service = new DatabaseService(mockConfig());

    await service.onModuleDestroy();

    expect(mockPool.end).toHaveBeenCalledTimes(1);
  });
});
