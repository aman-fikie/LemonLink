import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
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
import { MAX_POST_MEDIA_BYTES } from '../media/media.service';
import {
  CreatePostDto,
  PostDto,
  PostPageDto,
  UpdatePostDto,
} from './dto/posts.dto';
import { PostsService } from './posts.service';

@ApiTags('Social Feed')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller()
export class PostsController {
  constructor(private readonly postsService: PostsService) {}

  @Post('posts')
  @HttpCode(201)
  @ApiOperation({
    summary: 'Create a post',
    description:
      'Creates a post with optional text and/or media URL. Visibility is public or connections.',
  })
  @ApiCreatedResponse({ type: PostDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async createPost(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreatePostDto,
  ): Promise<PostDto> {
    return this.postsService.createPost(user.id, dto);
  }

  @Get('posts')
  @ApiOperation({
    summary: 'List the visible social feed',
    description:
      'Returns public posts and connections-only posts from connections, newest first, with cursor pagination.',
  })
  @ApiOkResponse({ type: PostPageDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async listFeed(
    @CurrentUser() user: AuthenticatedUser,
    @Query('limit') limit?: string,
    @Query('cursor') cursor?: string,
  ): Promise<PostPageDto> {
    return this.postsService.listFeed(
      user.id,
      this.parseLimit(limit),
      cursor ?? null,
    );
  }

  @Get('feed')
  @ApiOperation({
    summary: 'List the connections feed',
    description:
      'Returns the signed-in user posts and posts from accepted connections, newest first, with cursor pagination.',
  })
  @ApiOkResponse({ type: PostPageDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async listConnectionsFeed(
    @CurrentUser() user: AuthenticatedUser,
    @Query('limit') limit?: string,
    @Query('cursor') cursor?: string,
  ): Promise<PostPageDto> {
    return this.postsService.listConnectionsFeed(
      user.id,
      this.parseLimit(limit),
      cursor ?? null,
    );
  }

  @Get('users/:id/posts')
  @ApiOperation({
    summary: 'List posts on a profile',
    description:
      'Returns posts by one user that are visible to the signed-in user, newest first, with cursor pagination.',
  })
  @ApiParam({ name: 'id', description: 'Author user id' })
  @ApiOkResponse({ type: PostPageDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async listUserPosts(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('limit') limit?: string,
    @Query('cursor') cursor?: string,
  ): Promise<PostPageDto> {
    return this.postsService.listUserPosts(
      user.id,
      id,
      this.parseLimit(limit),
      cursor ?? null,
    );
  }

  @Post('posts/media')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Upload post media',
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
      limits: { fileSize: MAX_POST_MEDIA_BYTES, files: 1 },
    }),
  )
  async uploadMedia(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    const mediaUrl = await this.postsService.uploadMedia(user.id, file);
    return { mediaUrl };
  }

  @Get('posts/:id')
  @ApiOperation({
    summary: 'Get one post',
    description: 'Returns a post if it is visible to the signed-in user.',
  })
  @ApiParam({ name: 'id', description: 'Post id' })
  @ApiOkResponse({ type: PostDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async getPost(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PostDto> {
    return this.postsService.getPost(user.id, id);
  }

  @Patch('posts/:id')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Update a post',
    description: 'Only the author can update body, media, or visibility.',
  })
  @ApiParam({ name: 'id', description: 'Post id' })
  @ApiOkResponse({ type: PostDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiForbiddenResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async updatePost(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePostDto,
  ): Promise<PostDto> {
    return this.postsService.updatePost(user.id, id, dto);
  }

  @Delete('posts/:id')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Delete a post',
    description: 'Soft-deletes a post. Only the author can delete it.',
  })
  @ApiParam({ name: 'id', description: 'Post id' })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiForbiddenResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async deletePost(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.postsService.deletePost(user.id, id);
  }

  private parseLimit(limit?: string): number {
    const parsed = limit ? Number(limit) : 20;
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return 20;
    }
    return Math.min(Math.floor(parsed), 50);
  }
}
