import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import {
  ageBandFor,
  calculateAge,
  MINIMUM_AGE_YEARS,
  parseIsoDate,
} from './age.util';
import { COMMON_PASSWORDS, normalizeIdentifier } from './auth.constants';
import { AccountConflictError, AuthRepository } from './auth.repository';
import type { AuthenticatedUser, UserRecord } from './auth.types';
import type {
  LoginDto,
  RegisterDto,
  UpdateAccountDto,
} from './dto/register.dto';
import type {
  AuthResponseDto,
  AuthUserDto,
  LogoutResponseDto,
} from './dto/auth-response.dto';
import { PasswordService } from './password.service';
import {
  InvalidTokenError,
  TokenExpiredError,
  TokenService,
} from './token.service';

export interface RequestMeta {
  userAgent: string | null;
  ip: string | null;
}

@Injectable()
export class AuthService {
  private dummyHash?: Promise<string>;

  constructor(
    private readonly repository: AuthRepository,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
  ) {}

  private todayUtc(): Date {
    const now = new Date();
    return new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );
  }

  async register(
    dto: RegisterDto,
    meta: RequestMeta,
  ): Promise<AuthResponseDto> {
    const email = dto.email ?? null;
    const phone = dto.phone ?? null;
    if (!email && !phone) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Email or phone is required',
      });
    }

    const today = this.todayUtc();
    const dateOfBirth = parseIsoDate(dto.dateOfBirth);
    if (!dateOfBirth) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'dateOfBirth must be a valid date',
      });
    }
    if (dateOfBirth.getTime() > today.getTime()) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'dateOfBirth cannot be in the future',
      });
    }
    if (calculateAge(dateOfBirth, today) < MINIMUM_AGE_YEARS) {
      throw new BadRequestException({
        code: 'AGE_RESTRICTED',
        message: 'You must be at least 13 years old to use LEMONLINK',
      });
    }

    if (COMMON_PASSWORDS.has(dto.password.trim().toLowerCase())) {
      throw new BadRequestException({
        code: 'WEAK_PASSWORD',
        message: 'Choose a less common password',
      });
    }

    const passwordHash = await this.passwords.hash(dto.password);
    const refresh = this.tokens.generateRefreshToken();
    const familyId = randomUUID();

    let created: { sessionId: string; user: UserRecord };
    try {
      created = await this.repository.createAccountWithSession({
        username: dto.username,
        email,
        phone,
        passwordHash,
        dateOfBirth: dto.dateOfBirth,
        role: 'user',
        displayName: dto.displayName ?? dto.username,
        locale: dto.locale ?? 'en',
        familyId,
        refreshTokenHash: refresh.hash,
        refreshTtlSeconds: this.tokens.refreshTtlSeconds,
        userAgent: meta.userAgent,
        ip: meta.ip,
      });
    } catch (error) {
      if (error instanceof AccountConflictError) {
        throw new ConflictException({
          code: 'ACCOUNT_EXISTS',
          message: 'An account with these details already exists',
        });
      }
      throw error;
    }

    return this.buildResponse(created.user, created.sessionId, refresh.token);
  }

  async login(dto: LoginDto, meta: RequestMeta): Promise<AuthResponseDto> {
    const identifier = normalizeIdentifier(dto.identifier);
    const user = await this.repository.findUserByIdentifier(identifier);

    if (!user) {
      // Verify against a dummy hash so unknown-user and wrong-password
      // requests take a similar amount of time.
      await this.passwords.verify(await this.getDummyHash(), dto.password);
      throw new UnauthorizedException({
        code: 'INVALID_CREDENTIALS',
        message: 'Email, phone, username, or password is not correct',
      });
    }

    const passwordMatches = await this.passwords.verify(
      user.password_hash,
      dto.password,
    );
    if (!passwordMatches) {
      throw new UnauthorizedException({
        code: 'INVALID_CREDENTIALS',
        message: 'Email, phone, username, or password is not correct',
      });
    }

    if (user.status !== 'active') {
      throw new ForbiddenException({
        code: 'ACCOUNT_INACTIVE',
        message: 'This account is not active',
      });
    }

    const refresh = this.tokens.generateRefreshToken();
    const sessionId = await this.repository.createSession({
      userId: user.id,
      familyId: randomUUID(),
      refreshTokenHash: refresh.hash,
      refreshTtlSeconds: this.tokens.refreshTtlSeconds,
      userAgent: meta.userAgent,
      ip: meta.ip,
    });

    return this.buildResponse(user, sessionId, refresh.token);
  }

  async refresh(
    refreshToken: string,
    meta: RequestMeta,
  ): Promise<AuthResponseDto> {
    const oldHash = this.tokens.hashRefreshToken(refreshToken);
    const next = this.tokens.generateRefreshToken();

    const result = await this.repository.rotateRefreshToken({
      oldHash,
      newHash: next.hash,
      refreshTtlSeconds: this.tokens.refreshTtlSeconds,
      userAgent: meta.userAgent,
      ip: meta.ip,
    });

    if (result.kind === 'reuse') {
      throw new UnauthorizedException({
        code: 'REFRESH_TOKEN_REUSED',
        message: 'Refresh token is no longer valid',
      });
    }
    if (result.kind === 'invalid') {
      throw new UnauthorizedException({
        code: 'REFRESH_TOKEN_INVALID',
        message: 'Refresh token is invalid or expired',
      });
    }
    if (result.kind === 'inactive') {
      throw new ForbiddenException({
        code: 'ACCOUNT_INACTIVE',
        message: 'This account is not active',
      });
    }

    return this.buildResponse(result.user, result.sessionId, next.token);
  }

  async logout(userId: string, sessionId: string): Promise<LogoutResponseDto> {
    await this.repository.revokeSession(sessionId, userId);
    return { success: true };
  }

  async logoutAll(userId: string): Promise<LogoutResponseDto> {
    const revokedSessions = await this.repository.revokeAllSessions(userId);
    return { success: true, revokedSessions };
  }

  async getCurrentUser(userId: string): Promise<AuthUserDto> {
    const user = await this.repository.findUserById(userId);
    if (!user || user.status !== 'active') {
      throw new UnauthorizedException({
        code: 'SESSION_REVOKED',
        message: 'Session is no longer valid',
      });
    }
    return this.toUserDto(user);
  }

  async updateAccount(
    userId: string,
    dto: UpdateAccountDto,
  ): Promise<AuthUserDto> {
    const existing = await this.repository.findUserById(userId);
    if (!existing || existing.status !== 'active') {
      throw new UnauthorizedException({
        code: 'SESSION_REVOKED',
        message: 'Session is no longer valid',
      });
    }

    const bio =
      dto.bio === undefined
        ? undefined
        : dto.bio.trim() === ''
          ? null
          : dto.bio.trim();

    try {
      const updated = await this.repository.updateAccount(userId, {
        displayName: dto.displayName,
        bio,
        locale: dto.locale,
        email: dto.email,
        phone: dto.phone,
      });
      return this.toUserDto(updated);
    } catch (error) {
      if (error instanceof AccountConflictError) {
        throw new ConflictException({
          code: 'ACCOUNT_EXISTS',
          message: 'An account with these details already exists',
        });
      }
      throw error;
    }
  }

  /**
   * Suspend an active account and revoke all sessions immediately, so REST,
   * Socket.IO, and every backend instance reject the user at once.
   */
  async suspendAccount(
    userId: string,
  ): Promise<{ userId: string; suspended: boolean }> {
    return this.repository.suspendUser(userId);
  }

  /** Same as [suspendAccount] inside a caller-owned moderation transaction. */
  async suspendAccountInTransaction(
    client: PoolClient,
    userId: string,
  ): Promise<{ userId: string; suspended: boolean }> {
    return this.repository.suspendUserInTransaction(client, userId);
  }

  async findAccountStatus(
    userId: string,
  ): Promise<'active' | 'suspended' | 'deleted' | null> {
    return this.repository.findUserStatus(userId);
  }

  /**
   * Verify an access JWT and confirm its session is still active and the user
   * is not suspended. Called by JwtAuthGuard on every protected request.
   */
  async authenticateAccessToken(token: string): Promise<AuthenticatedUser> {
    const result = await this.authenticateToken(token);
    return result.user;
  }

  /**
   * Same check as [authenticateAccessToken], plus the access token expiry.
   * The Socket.IO gateway uses the expiry to close sockets when the token ends.
   */
  async authenticateSocketToken(token: string): Promise<{
    user: AuthenticatedUser;
    expiresAt: Date | null;
  }> {
    return this.authenticateToken(token);
  }

  private async authenticateToken(token: string): Promise<{
    user: AuthenticatedUser;
    expiresAt: Date | null;
  }> {
    let claims;
    try {
      claims = await this.tokens.verifyAccessToken(token);
    } catch (error) {
      if (error instanceof TokenExpiredError) {
        throw new UnauthorizedException({
          code: 'TOKEN_EXPIRED',
          message: 'Access token has expired',
        });
      }
      if (error instanceof InvalidTokenError) {
        throw new UnauthorizedException({
          code: 'INVALID_TOKEN',
          message: 'Invalid access token',
        });
      }
      throw error;
    }

    const session = await this.repository.findActiveSessionWithUser(claims.sid);
    if (!session || session.user.id !== claims.sub) {
      throw new UnauthorizedException({
        code: 'SESSION_REVOKED',
        message: 'Session is no longer valid',
      });
    }

    return {
      user: {
        ...this.toUserDto(session.user),
        sessionId: session.sessionId,
      },
      expiresAt: claims.exp ? new Date(claims.exp * 1000) : null,
    };
  }

  private async buildResponse(
    user: UserRecord,
    sessionId: string,
    refreshToken: string,
  ): Promise<AuthResponseDto> {
    const accessToken = await this.tokens.signAccessToken({
      sub: user.id,
      sid: sessionId,
      role: user.role,
    });
    return {
      user: this.toUserDto(user),
      tokens: {
        accessToken,
        refreshToken,
        tokenType: 'Bearer',
        expiresIn: this.tokens.accessTtlSeconds,
      },
    };
  }

  private toUserDto(user: UserRecord): AuthUserDto {
    const birth = new Date(`${user.date_of_birth}T00:00:00.000Z`);
    return {
      id: user.id,
      username: user.username,
      email: user.email,
      phone: user.phone,
      displayName: user.display_name,
      bio: user.bio,
      locale: user.locale,
      role: user.role,
      status: user.status,
      ageBand: ageBandFor(birth, this.todayUtc()),
      createdAt:
        user.created_at instanceof Date
          ? user.created_at.toISOString()
          : new Date(user.created_at).toISOString(),
    };
  }

  private async getDummyHash(): Promise<string> {
    if (!this.dummyHash) {
      this.dummyHash = this.passwords.hash(`dummy-${randomUUID()}-password`);
    }
    return this.dummyHash;
  }
}
