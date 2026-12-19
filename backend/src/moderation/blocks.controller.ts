import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ApiErrorDto } from '../common/dto/api-error.dto';
import { BlocksService } from './blocks.service';
import {
  BlockListDto,
  BlockResponseDto,
  BlockUserDto,
  ListBlocksQueryDto,
  UnblockResponseDto,
} from './dto/moderation.dto';

@ApiTags('Blocks')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('blocks')
export class BlocksController {
  constructor(private readonly blocksService: BlocksService) {}

  @Get()
  @ApiOperation({
    summary: 'List users I blocked',
    description:
      'Visible only to the blocker. Newest first with cursor pagination. The blocked user is not told.',
  })
  @ApiOkResponse({ type: BlockListDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async listBlocks(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListBlocksQueryDto,
  ): Promise<BlockListDto> {
    return this.blocksService.listBlocks(
      user.id,
      query.limit ?? 20,
      query.cursor ?? null,
    );
  }

  @Post()
  @HttpCode(201)
  @ApiOperation({
    summary: 'Block a user (full blocking)',
    description:
      'Creates a full block: removes the connection, cancels pending Lemon Exchanges, ends active calls, invalidates caches, and emits user.blocked. Idempotent for an existing block.',
  })
  @ApiCreatedResponse({ type: BlockResponseDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async blockUser(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: BlockUserDto,
  ): Promise<BlockResponseDto> {
    return this.blocksService.blockUser(user.id, dto.userId);
  }

  @Delete(':userId')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Unblock a user',
    description:
      'Removes the block. It does not restore the old connection; a new Lemon Exchange acceptance is required.',
  })
  @ApiParam({ name: 'userId', description: 'Blocked user id' })
  @ApiOkResponse({ type: UnblockResponseDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async unblockUser(
    @CurrentUser() user: AuthenticatedUser,
    @Param('userId', ParseUUIDPipe) userId: string,
  ): Promise<UnblockResponseDto> {
    return this.blocksService.unblockUser(user.id, userId);
  }
}
