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
  DeviceTokenDto,
  ListNotificationsQueryDto,
  NotificationDto,
  NotificationListDto,
  ReadAllNotificationsDto,
  RegisterDeviceDto,
  UnreadCountDto,
} from './dto/notifications.dto';
import { NotificationsService } from './notifications.service';

@ApiTags('Notifications')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @ApiOperation({
    summary: 'List my notifications',
    description:
      'Returns the signed-in user’s notifications newest first, with cursor pagination and the total unread count. Users can see only their own notifications.',
  })
  @ApiOkResponse({ type: NotificationListDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListNotificationsQueryDto,
  ): Promise<NotificationListDto> {
    return this.notifications.listNotifications(user.id, query);
  }

  @Get('unread-count')
  @ApiOperation({
    summary: 'Unread notification count',
    description:
      'Returns the count of unread notifications for the signed-in user.',
  })
  @ApiOkResponse({ type: UnreadCountDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async unreadCount(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<UnreadCountDto> {
    return this.notifications.unreadCount(user.id);
  }

  @Post('read-all')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Mark all my notifications read',
    description:
      'Marks every unread notification of the signed-in user as read.',
  })
  @ApiOkResponse({ type: ReadAllNotificationsDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async readAll(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ReadAllNotificationsDto> {
    return this.notifications.markAllRead(user.id);
  }

  @Patch(':id/read')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Mark one notification read',
    description:
      'Marks one notification read. Repeating the call is idempotent. A notification that belongs to another user returns 404 NOTIFICATION_NOT_FOUND.',
  })
  @ApiParam({ name: 'id', description: 'Notification id' })
  @ApiOkResponse({ type: NotificationDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async markRead(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<NotificationDto> {
    return this.notifications.markRead(user.id, id);
  }
}

@ApiTags('Devices')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('devices')
export class DevicesController {
  constructor(private readonly notifications: NotificationsService) {}

  @Post()
  @HttpCode(201)
  @ApiOperation({
    summary: 'Register or refresh a push device',
    description:
      'Registers an APNs device token (iOS) or UnifiedPush endpoint URL (Android, for example ntfy). Firebase is not used. Registering the same endpoint again refreshes lastSeenAt and assigns it to the signed-in user.',
  })
  @ApiCreatedResponse({ type: DeviceTokenDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async register(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: RegisterDeviceDto,
  ): Promise<DeviceTokenDto> {
    return this.notifications.registerDevice(user.id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Remove a push device',
    description:
      'Removes one of the signed-in user’s registered devices. Another user’s device returns 404 DEVICE_NOT_FOUND.',
  })
  @ApiParam({ name: 'id', description: 'Device id' })
  @ApiNoContentResponse({ description: 'Device removed.' })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.notifications.deleteDevice(user.id, id);
  }
}
