import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiPayloadTooLargeResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { memoryStorage } from 'multer';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ApiErrorDto } from '../common/dto/api-error.dto';
import { MAX_AVATAR_BYTES } from '../media/media.service';
import {
  CreateProfileDto,
  OwnProfileDto,
  PublicProfileDto,
  UpdateProfileDto,
} from './dto/profile.dto';
import { ProfilesService } from './profiles.service';

@ApiTags('Profiles')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('profiles')
export class ProfilesController {
  constructor(private readonly profilesService: ProfilesService) {}

  @Get('me')
  @ApiOperation({
    summary: 'Get my profile',
    description:
      'Returns the signed-in user’s own profile. Email, phone, date of birth, password data, and tokens are never returned by profile endpoints.',
  })
  @ApiOkResponse({ type: OwnProfileDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({
    type: ApiErrorDto,
    description: 'PROFILE_NOT_FOUND when no profile row exists.',
  })
  async getMe(@CurrentUser() user: AuthenticatedUser) {
    return this.profilesService.getMyProfile(user.id);
  }

  @Post('me')
  @ApiOperation({
    summary: 'Create my profile',
    description:
      'Creates the signed-in user’s profile when it is missing. Registration normally creates it already; this then returns 409 PROFILE_EXISTS.',
  })
  @ApiCreatedResponse({ type: OwnProfileDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  @ApiConflictResponse({
    type: ApiErrorDto,
    description: 'PROFILE_EXISTS when the user already has a profile.',
  })
  @HttpCode(201)
  async createMe(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateProfileDto,
  ) {
    return this.profilesService.createMyProfile(user.id, dto);
  }

  @Patch('me')
  @ApiOperation({
    summary: 'Update my profile',
    description:
      'Updates displayName, bio, and locale for the signed-in user only. The user id always comes from the access token, never the body. Send an empty bio to clear it.',
  })
  @ApiOkResponse({ type: OwnProfileDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  async updateMe(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateProfileDto,
  ) {
    return this.profilesService.updateMyProfile(user.id, dto);
  }

  @Post('me/avatar')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Upload my profile photo',
    description:
      'Multipart upload with an `avatar` file. Accepts JPEG, PNG, or WebP images up to 2 MB, checked by file content. Replaces and deletes the previous managed avatar.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['avatar'],
      properties: {
        avatar: { type: 'string', format: 'binary' },
      },
    },
  })
  @ApiOkResponse({ type: OwnProfileDto })
  @ApiBadRequestResponse({
    type: ApiErrorDto,
    description: 'VALIDATION_ERROR or INVALID_MEDIA_TYPE.',
  })
  @ApiPayloadTooLargeResponse({
    type: ApiErrorDto,
    description: 'PAYLOAD_TOO_LARGE when the image is over 2 MB.',
  })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  @UseInterceptors(
    FileInterceptor('avatar', {
      storage: memoryStorage(),
      limits: { fileSize: MAX_AVATAR_BYTES, files: 1 },
    }),
  )
  async uploadAvatar(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    return this.profilesService.uploadAvatar(user.id, file);
  }

  @Get(':username')
  @ApiOperation({
    summary: 'Get a public profile',
    description:
      'Returns basic public profile information for a registered user: id, username, displayName, bio, avatarUrl, and coverUrl. Returns 404 for unknown, suspended, deleted, or blocked profiles (blocking is enforced in both directions).',
  })
  @ApiParam({ name: 'username', example: 'abebe_addis' })
  @ApiOkResponse({ type: PublicProfileDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({
    type: ApiErrorDto,
    description: 'PROFILE_NOT_FOUND when the profile is not visible.',
  })
  async getPublic(
    @CurrentUser() user: AuthenticatedUser,
    @Param('username') username: string,
  ) {
    return this.profilesService.getPublicProfile(user.id, username);
  }
}
