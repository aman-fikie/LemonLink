import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNoContentResponse,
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
  ConnectionListDto,
  ListConnectionsQueryDto,
} from './dto/connection.dto';
import { ConnectionsService } from './connections.service';

@ApiTags('Connections')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('connections')
export class ConnectionsController {
  constructor(private readonly connectionsService: ConnectionsService) {}

  @Get()
  @ApiOperation({
    summary: 'List my established connections',
    description:
      'Returns accepted connections of the signed-in user, newest first. A connection exists only after the recipient accepted a Lemon Exchange.',
  })
  @ApiOkResponse({ type: ConnectionListDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListConnectionsQueryDto,
  ): Promise<ConnectionListDto> {
    return this.connectionsService.listConnections(user.id, query);
  }

  @Delete(':userId')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Remove a connection',
    description:
      'Disconnects the signed-in user from another user. Either side can remove a connection. Exchange history is kept.',
  })
  @ApiParam({ name: 'userId', description: 'The other user id' })
  @ApiNoContentResponse({ description: 'Connection removed.' })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({
    type: ApiErrorDto,
    description: 'CONNECTION_NOT_FOUND when the users are not connected.',
  })
  async remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('userId', ParseUUIDPipe) otherUserId: string,
  ): Promise<void> {
    await this.connectionsService.removeConnection(user.id, otherUserId);
  }
}
