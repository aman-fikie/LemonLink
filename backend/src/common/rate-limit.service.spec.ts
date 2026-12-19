import { HttpException } from '@nestjs/common';
import type { RedisService } from '../infra/redis.service';
import { RateLimitService } from './rate-limit.service';

describe('RateLimitService', () => {
  it('allows requests up to the limit and rejects requests over it', async () => {
    let count = 0;
    const client = {
      incr: jest.fn(async () => {
        count += 1;
        return count;
      }),
      expire: jest.fn(async () => 1),
    };
    const service = new RateLimitService({ client } as unknown as RedisService);

    await expect(service.consume('key', 2, 60)).resolves.toEqual({
      allowed: true,
      retryAfterSeconds: 0,
    });
    expect(client.expire).toHaveBeenCalledWith('key', 60);
    await expect(service.consume('key', 2, 60)).resolves.toEqual({
      allowed: true,
      retryAfterSeconds: 0,
    });
    await expect(service.consume('key', 2, 60)).resolves.toEqual({
      allowed: false,
      retryAfterSeconds: 60,
    });
  });

  it('throws a stable RATE_LIMITED error when enforced', async () => {
    const service = new RateLimitService({
      client: {
        incr: jest.fn(async () => 11),
        expire: jest.fn(async () => 1),
      },
    } as unknown as RedisService);

    await expect(service.enforce('key', 10, 60)).rejects.toBeInstanceOf(
      HttpException,
    );
    try {
      await service.enforce('key', 10, 60);
    } catch (error) {
      const exception = error as HttpException;
      expect(exception.getStatus()).toBe(429);
      expect(exception.getResponse()).toMatchObject({ code: 'RATE_LIMITED' });
    }
  });

  it('fails open when Redis is unavailable', async () => {
    const service = new RateLimitService({
      client: {
        incr: jest.fn(async () => {
          throw new Error('redis down');
        }),
        expire: jest.fn(async () => 1),
      },
    } as unknown as RedisService);

    await expect(service.consume('key', 1, 60)).resolves.toEqual({
      allowed: true,
      retryAfterSeconds: 0,
    });
  });

  it('allows requests when the Redis client is not ready', async () => {
    const service = new RateLimitService({} as RedisService);
    await expect(service.consume('key', 1, 60)).resolves.toEqual({
      allowed: true,
      retryAfterSeconds: 0,
    });
  });
});
