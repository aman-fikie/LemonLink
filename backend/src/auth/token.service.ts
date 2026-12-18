import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as jwt from 'jsonwebtoken';
import { createHash, randomBytes } from 'node:crypto';
import type { PlatformRole } from './auth.types';

export interface AccessTokenClaims {
  sub: string;
  sid: string;
  role: PlatformRole;
  iat?: number;
  exp?: number;
}

export class TokenExpiredError extends Error {}
export class InvalidTokenError extends Error {}

/**
 * Creates and verifies access JWTs (HS256) and opaque refresh tokens.
 *
 * Access tokens are stateless to verify on any instance, but every request
 * still checks the `sid` session row in PostgreSQL, so logout works on every
 * instance immediately. Refresh tokens are random 256-bit values; only their
 * SHA-256 hash is stored in `sessions`.
 */
@Injectable()
export class TokenService {
  private readonly secret: string;
  readonly accessTtlSeconds: number;
  readonly refreshTtlSeconds: number;

  constructor(config: ConfigService) {
    const secret = config.get<string>('JWT_ACCESS_SECRET');
    if (!secret) {
      throw new Error('JWT_ACCESS_SECRET is not configured');
    }
    this.secret = secret;
    this.accessTtlSeconds = config.get<number>('JWT_ACCESS_TTL_SECONDS') ?? 900;
    this.refreshTtlSeconds =
      config.get<number>('JWT_REFRESH_TTL_SECONDS') ?? 2592000;
  }

  signAccessToken(claims: {
    sub: string;
    sid: string;
    role: PlatformRole;
  }): Promise<string> {
    const token = jwt.sign(claims, this.secret, {
      algorithm: 'HS256',
      expiresIn: this.accessTtlSeconds,
    });
    return Promise.resolve(token);
  }

  verifyAccessToken(token: string): Promise<AccessTokenClaims> {
    try {
      const payload = jwt.verify(token, this.secret, {
        algorithms: ['HS256'],
      });
      if (
        typeof payload === 'string' ||
        typeof payload.sub !== 'string' ||
        typeof payload.sid !== 'string' ||
        (payload.role !== 'user' && payload.role !== 'moderator')
      ) {
        return Promise.reject(new InvalidTokenError('Malformed token claims'));
      }
      return Promise.resolve({
        sub: payload.sub,
        sid: payload.sid,
        role: payload.role,
        iat: payload.iat,
        exp: payload.exp,
      });
    } catch (error) {
      if (error instanceof InvalidTokenError) {
        return Promise.reject(error);
      }
      if (
        error instanceof jwt.TokenExpiredError ||
        (error instanceof Error && error.name === 'TokenExpiredError')
      ) {
        return Promise.reject(new TokenExpiredError('Access token expired'));
      }
      return Promise.reject(new InvalidTokenError('Invalid access token'));
    }
  }

  generateRefreshToken(): { token: string; hash: string } {
    const token = randomBytes(32).toString('base64url');
    return { token, hash: this.hashRefreshToken(token) };
  }

  hashRefreshToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}
