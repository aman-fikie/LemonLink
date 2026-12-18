import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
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
  ApiConsumes,
  ApiCreatedResponse,
  ApiForbiddenResponse,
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
import { MAX_STORY_MEDIA_BYTES } from '../media/media.service';
import { CreateStoryDto, StoryDto, StoryFeedDto } from './dto/stories.dto';
import { StoriesService } from './stories.service';

@ApiTags('Stories')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('stories')
export class StoriesController {
  constructor(private readonly storiesService: StoriesService) {}

  @Post()
  @HttpCode(201)
  @ApiOperation({
    summary: 'Create a 24-hour story',
    description:
      'Creates a story with a caption and/or managed story media. Visibility is public or connections. expiresAt is set by the database to createdAt + 24 hours.',
  })
  @ApiCreatedResponse({ type: StoryDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async createStory(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateStoryDto,
  ): Promise<StoryDto> {
    return this.storiesService.createStory(user.id, dto);
  }

  @Get()
  @ApiOperation({
    summary: 'List visible active stories grouped by author',
    description:
      'Returns unexpired, non-deleted public stories and connections-only stories from accepted connections, plus the viewer own stories. Blocked pairs and suspended authors are excluded.',
  })
  @ApiOkResponse({ type: StoryFeedDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async listStories(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<StoryFeedDto> {
    return this.storiesService.listStories(user.id);
  }

  @Post('media')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Upload story media',
    description:
      'Multipart upload with a `media` file. Accepts JPEG, PNG, or WebP images up to 5 MB.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['media'],
      properties: {
        media: { type: 'string', format: 'binary' },
      },
    },
  })
  @ApiOkResponse({ description: 'Returns { mediaUrl }' })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiPayloadTooLargeResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  @UseInterceptors(
    FileInterceptor('media', {
      storage: memoryStorage(),
      limits: { fileSize: MAX_STORY_MEDIA_BYTES, files: 1 },
    }),
  )
  async uploadMedia(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<{ mediaUrl: string }> {
    const mediaUrl = await this.storiesService.uploadMedia(user.id, file);
    return { mediaUrl };
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Delete an own story early',
    description:
      'Soft-deletes an active own story and removes its managed media. Only the author can delete it.',
  })
  @ApiParam({ name: 'id', description: 'Story id' })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiForbiddenResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async deleteStory(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.storiesService.deleteStory(user.id, id);
  }
}
