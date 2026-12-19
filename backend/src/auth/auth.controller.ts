import {
  Body,
  Controller,
  Get,
  HttpCode,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { createHash } from 'node:crypto';
import type { Request } from 'express';
import { RateLimitService } from '../common/rate-limit.service';
import { AuthService, type RequestMeta } from './auth.service';
import type { AuthenticatedUser } from './auth.types';
import { CurrentUser } from './decorators/current-user.decorator';
import { ApiErrorDto } from '../common/dto/api-error.dto';
import {
  AuthResponseDto,
  AuthUserDto,
  LogoutResponseDto,
} from './dto/auth-response.dto';
import {
  LoginDto,
  RefreshTokenDto,
  RegisterDto,
  UpdateAccountDto,
} from './dto/register.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';

const AUTH_RATE_LIMITS = {
  registerIp: { limit: 20, windowSeconds: 3600 },
  registerIdentifier: { limit: 5, windowSeconds: 3600 },
  loginIp: { limit: 30, windowSeconds: 900 },
  loginIdentifier: { limit: 10, windowSeconds: 900 },
  refreshIp: { limit: 60, windowSeconds: 900 },
} as const;

function identifierHash(value: string): string {
  return createHash('sha256').update(value.trim().toLowerCase()).digest('hex');
}

function requestMeta(req: Request): RequestMeta {
  const headerAgent = req.headers['user-agent'];
  const userAgent =
    typeof headerAgent === 'string' && headerAgent.trim() !== ''
      ? headerAgent.trim().slice(0, 500)
      : null;
  return { userAgent, ip: req.ip ?? null };
}

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly rateLimit: RateLimitService,
  ) {}

  @Post('register')
  @ApiOperation({
    summary: 'Create an account',
    description:
      'Creates a user, profile, and signed-in session. Requires username, password, date of birth (13+ enforced on the server), and at least one of email or phone. No email/SMS verification is done in this milestone because the verification method is an open SRS decision.',
  })
  @ApiCreatedResponse({ type: AuthResponseDto })
  @ApiBadRequestResponse({
    type: ApiErrorDto,
    description:
      'VALIDATION_ERROR, AGE_RESTRICTED (under 13), or WEAK_PASSWORD.',
  })
  @ApiConflictResponse({
    type: ApiErrorDto,
    description: 'ACCOUNT_EXISTS when username, email, or phone is taken.',
  })
  @HttpCode(201)
  async register(@Body() dto: RegisterDto, @Req() req: Request) {
    const identifier = dto.email ?? dto.phone ?? dto.username;
    await this.rateLimit.enforce(
      `rl:auth:register:ip:${req.ip ?? 'unknown'}`,
      AUTH_RATE_LIMITS.registerIp.limit,
      AUTH_RATE_LIMITS.registerIp.windowSeconds,
    );
    await this.rateLimit.enforce(
      `rl:auth:register:id:${identifierHash(identifier)}`,
      AUTH_RATE_LIMITS.registerIdentifier.limit,
      AUTH_RATE_LIMITS.registerIdentifier.windowSeconds,
    );
    return this.authService.register(dto, requestMeta(req));
  }

  @Post('login')
  @ApiOperation({
    summary: 'Log in',
    description:
      'Logs in with username, email, or phone plus password. Unknown accounts and wrong passwords return the same 401 INVALID_CREDENTIALS response.',
  })
  @ApiOkResponse({ type: AuthResponseDto })
  @ApiUnauthorizedResponse({
    type: ApiErrorDto,
    description: 'INVALID_CREDENTIALS.',
  })
  @ApiForbiddenResponse({
    type: ApiErrorDto,
    description: 'ACCOUNT_INACTIVE for suspended or deleted accounts.',
  })
  @HttpCode(200)
  async login(@Body() dto: LoginDto, @Req() req: Request) {
    await this.rateLimit.enforce(
      `rl:auth:login:ip:${req.ip ?? 'unknown'}`,
      AUTH_RATE_LIMITS.loginIp.limit,
      AUTH_RATE_LIMITS.loginIp.windowSeconds,
    );
    await this.rateLimit.enforce(
      `rl:auth:login:id:${identifierHash(dto.identifier)}`,
      AUTH_RATE_LIMITS.loginIdentifier.limit,
      AUTH_RATE_LIMITS.loginIdentifier.windowSeconds,
    );
    return this.authService.login(dto, requestMeta(req));
  }

  @Post('refresh')
  @ApiOperation({
    summary: 'Rotate a refresh token',
    description:
      'Exchanges a valid refresh token for a new access token and a new refresh token. Reuse of an old refresh token revokes the whole session family and returns 401.',
  })
  @ApiBody({ type: RefreshTokenDto })
  @ApiOkResponse({ type: AuthResponseDto })
  @ApiUnauthorizedResponse({
    type: ApiErrorDto,
    description: 'REFRESH_TOKEN_INVALID or REFRESH_TOKEN_REUSED.',
  })
  @HttpCode(200)
  async refresh(@Body() dto: RefreshTokenDto, @Req() req: Request) {
    await this.rateLimit.enforce(
      `rl:auth:refresh:ip:${req.ip ?? 'unknown'}`,
      AUTH_RATE_LIMITS.refreshIp.limit,
      AUTH_RATE_LIMITS.refreshIp.windowSeconds,
    );
    return this.authService.refresh(dto.refreshToken, requestMeta(req));
  }

  @Post('logout')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Log out of the current session',
    description:
      'Revokes the current session row. The access token and refresh token for this session stop working immediately on every backend instance.',
  })
  @ApiOkResponse({ type: LogoutResponseDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  @HttpCode(200)
  async logout(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.logout(user.id, user.sessionId);
  }

  @Post('logout-all')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Log out of all sessions',
    description: 'Revokes every active session for the current user.',
  })
  @ApiOkResponse({ type: LogoutResponseDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  @HttpCode(200)
  async logoutAll(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.logoutAll(user.id);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Get the current account',
    description:
      'Returns the signed-in account and profile fields. Email, phone, date of birth, and password hash are never returned for other users.',
  })
  @ApiOkResponse({ type: AuthUserDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async me(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.getCurrentUser(user.id);
  }

  @Patch('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Update the current account',
    description:
      'Updates displayName, bio, locale, and optionally email or phone. At least one of email or phone must remain set.',
  })
  @ApiOkResponse({ type: AuthUserDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  @ApiConflictResponse({
    type: ApiErrorDto,
    description: 'ACCOUNT_EXISTS when the new email or phone is taken.',
  })
  async updateMe(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateAccountDto,
  ) {
    return this.authService.updateAccount(user.id, dto);
  }
}
