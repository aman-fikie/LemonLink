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
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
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
import {
  ConversationDto,
  ConversationListDto,
  ListConversationsQueryDto,
  ListMessagesQueryDto,
  MarkReadDto,
  MessageDto,
  MessageListDto,
  OpenDirectConversationDto,
  ReadReceiptDto,
  SendMessageDto,
} from './dto/messaging.dto';
import { MessagingService } from './messaging.service';

@ApiTags('Private Messaging')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller()
export class MessagingController {
  constructor(private readonly messagingService: MessagingService) {}

  @Post('conversations/direct')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Create or retrieve a private conversation',
    description:
      'Opens the direct conversation with an established connection. Only connected, non-blocked users can start a conversation (FR-23, FR-24, FR-28). Returns the existing conversation when it already exists.',
  })
  @ApiOkResponse({ type: ConversationDto })
  @ApiBadRequestResponse({
    type: ApiErrorDto,
    description: 'VALIDATION_ERROR or SELF_CONVERSATION_NOT_ALLOWED.',
  })
  @ApiForbiddenResponse({
    type: ApiErrorDto,
    description:
      'CONNECTION_REQUIRED when the users are not connected, or MESSAGING_BLOCKED when a block exists.',
  })
  @ApiNotFoundResponse({
    type: ApiErrorDto,
    description: 'USER_NOT_FOUND for an unknown or inactive user.',
  })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async openDirectConversation(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: OpenDirectConversationDto,
  ): Promise<ConversationDto> {
    return this.messagingService.openDirectConversation(user.id, dto.userId);
  }

  @Get('conversations')
  @ApiOperation({
    summary: 'List my conversations',
    description:
      'Returns direct conversations of the signed-in user, newest activity first, with the other user, last message, unread count, and shared online presence. Blocked pairs are hidden.',
  })
  @ApiOkResponse({ type: ConversationListDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async listConversations(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListConversationsQueryDto,
  ): Promise<ConversationListDto> {
    return this.messagingService.listConversations(user.id, query);
  }

  @Get('conversations/:id')
  @ApiOperation({
    summary: 'Get one conversation',
    description:
      'Returns one direct conversation for an active member. Other users get 404 CONVERSATION_NOT_FOUND; blocked pairs get 403 MESSAGING_BLOCKED.',
  })
  @ApiParam({ name: 'id', description: 'Conversation id' })
  @ApiOkResponse({ type: ConversationDto })
  @ApiForbiddenResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async getConversation(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ConversationDto> {
    return this.messagingService.getConversation(user.id, id);
  }

  @Get('conversations/:id/messages')
  @ApiOperation({
    summary: 'Get conversation history',
    description:
      'Returns messages newest first with cursor pagination (nextCursor loads older messages). Deleted messages appear as tombstones with body null. Loading history marks incoming messages delivered.',
  })
  @ApiParam({ name: 'id', description: 'Conversation id' })
  @ApiOkResponse({ type: MessageListDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiForbiddenResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async listMessages(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListMessagesQueryDto,
  ): Promise<MessageListDto> {
    return this.messagingService.listMessages(user.id, id, query);
  }

  @Post('conversations/:id/messages')
  @HttpCode(201)
  @ApiOperation({
    summary: 'Send a text message',
    description:
      'Sends a text message (1 to 4000 characters, Unicode allowed) in a direct conversation. Requires an active connection and no block. A repeated clientEventId returns the existing message instead of a duplicate.',
  })
  @ApiParam({ name: 'id', description: 'Conversation id' })
  @ApiCreatedResponse({ type: MessageDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiForbiddenResponse({
    type: ApiErrorDto,
    description: 'CONNECTION_REQUIRED or MESSAGING_BLOCKED.',
  })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async sendMessage(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SendMessageDto,
  ): Promise<MessageDto> {
    return this.messagingService.sendMessage(user.id, id, dto);
  }

  @Patch('conversations/:id/read')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Mark conversation messages read',
    description:
      'Marks incoming messages read (all, or up to lastReadMessageId) and updates the member read marker. Returns the changed message ids and the receipt time.',
  })
  @ApiParam({ name: 'id', description: 'Conversation id' })
  @ApiOkResponse({ type: ReadReceiptDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiForbiddenResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async markRead(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MarkReadDto,
  ): Promise<ReadReceiptDto> {
    return this.messagingService.markRead(user.id, id, dto);
  }

  @Delete('messages/:id')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Delete my message',
    description:
      'Deletes one of the signed-in user’s own messages. The message becomes a tombstone: body and media are cleared and deletedAt is set. Other users get 403 MESSAGE_FORBIDDEN. Deletion has no time limit in this milestone (SRS rule still open).',
  })
  @ApiParam({ name: 'id', description: 'Message id' })
  @ApiOkResponse({ type: MessageDto })
  @ApiForbiddenResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async deleteMessage(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<MessageDto> {
    return this.messagingService.deleteMessage(user.id, id);
  }
}
