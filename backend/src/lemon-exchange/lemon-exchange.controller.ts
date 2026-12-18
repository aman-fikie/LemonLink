import {
  Body,
  Controller,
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
  ApiConflictResponse,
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
  ExchangeListDto,
  LemonExchangeDto,
  ListExchangesQueryDto,
  SendLemonDto,
} from './dto/lemon-exchange.dto';
import { LemonExchangeService } from './lemon-exchange.service';

@ApiTags('Lemon Exchange')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('lemon-exchanges')
export class LemonExchangeController {
  constructor(private readonly exchangeService: LemonExchangeService) {}

  @Post()
  @ApiOperation({
    summary: 'Send a digital lemon',
    description:
      'Sends a Lemon Exchange request to another active user. Sending does not create a connection. Blocked users, the sender themselves, already-connected users, and duplicate pending requests are rejected.',
  })
  @ApiCreatedResponse({ type: LemonExchangeDto })
  @ApiBadRequestResponse({
    type: ApiErrorDto,
    description: 'VALIDATION_ERROR or SELF_EXCHANGE_NOT_ALLOWED.',
  })
  @ApiForbiddenResponse({
    type: ApiErrorDto,
    description: 'EXCHANGE_BLOCKED when either user blocked the other.',
  })
  @ApiNotFoundResponse({
    type: ApiErrorDto,
    description:
      'RECIPIENT_NOT_FOUND when the recipient is unknown or inactive.',
  })
  @ApiConflictResponse({
    type: ApiErrorDto,
    description:
      'ALREADY_CONNECTED or EXCHANGE_ALREADY_PENDING for this user pair.',
  })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async send(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SendLemonDto,
  ): Promise<LemonExchangeDto> {
    return this.exchangeService.send(user.id, dto);
  }

  @Get()
  @ApiOperation({
    summary: 'List my lemon exchanges',
    description:
      'Returns incoming, outgoing, or all exchanges of the signed-in user with optional status filter, newest first. Use nextCursor for the next page.',
  })
  @ApiOkResponse({ type: ExchangeListDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListExchangesQueryDto,
  ): Promise<ExchangeListDto> {
    return this.exchangeService.list(user.id, query);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get one exchange and its status',
    description:
      'Returns exchange history and status for the sender or the recipient. Other users get 403 EXCHANGE_FORBIDDEN.',
  })
  @ApiParam({ name: 'id', description: 'Exchange id' })
  @ApiOkResponse({ type: LemonExchangeDto })
  @ApiForbiddenResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async getById(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<LemonExchangeDto> {
    return this.exchangeService.getById(user.id, id);
  }

  @Post(':id/accept')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Accept an incoming lemon exchange',
    description:
      'Only the recipient can accept. Acceptance marks the exchange accepted and creates the connection in one transaction. Accepting again returns the same result without creating a second connection.',
  })
  @ApiParam({ name: 'id', description: 'Exchange id' })
  @ApiOkResponse({ type: LemonExchangeDto })
  @ApiForbiddenResponse({
    type: ApiErrorDto,
    description:
      'EXCHANGE_FORBIDDEN when the caller is not the recipient, or EXCHANGE_BLOCKED.',
  })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiConflictResponse({
    type: ApiErrorDto,
    description: 'EXCHANGE_NOT_PENDING when the exchange already ended.',
  })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async accept(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<LemonExchangeDto> {
    return this.exchangeService.accept(user.id, id);
  }

  @Post(':id/decline')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Decline an incoming lemon exchange',
    description:
      'Only the recipient can decline. Declining does not create a connection. Declining again returns the same result.',
  })
  @ApiParam({ name: 'id', description: 'Exchange id' })
  @ApiOkResponse({ type: LemonExchangeDto })
  @ApiForbiddenResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiConflictResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async decline(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<LemonExchangeDto> {
    return this.exchangeService.decline(user.id, id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Cancel a pending lemon exchange',
    description:
      'Only the sender can cancel a pending exchange before the recipient responds.',
  })
  @ApiParam({ name: 'id', description: 'Exchange id' })
  @ApiOkResponse({ type: LemonExchangeDto })
  @ApiForbiddenResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiConflictResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<LemonExchangeDto> {
    return this.exchangeService.cancel(user.id, id);
  }
}
