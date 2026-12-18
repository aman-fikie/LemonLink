import { Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const logger = new Logger('HTTP');

/**
 * Express middleware that adds a request id and logs one line per finished
 * request. It never logs request bodies, headers, passwords, or tokens.
 */
export function requestLoggerMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const incoming = req.headers['x-request-id'];
  const requestId =
    typeof incoming === 'string' && incoming.trim() !== ''
      ? incoming.trim()
      : randomUUID();
  const startedAt = Date.now();

  req.headers['x-request-id'] = requestId;
  res.setHeader('X-Request-Id', requestId);

  res.on('finish', () => {
    const durationMs = Date.now() - startedAt;
    logger.log(
      `${req.method} ${req.originalUrl ?? req.url} ${res.statusCode} ${durationMs}ms requestId=${requestId}`,
    );
  });

  next();
}
