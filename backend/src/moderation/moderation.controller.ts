import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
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
  ListReportsQueryDto,
  ReportDetailDto,
  ReportListDto,
  UpdateReportDto,
} from './dto/moderation.dto';
import { ModerationService } from './moderation.service';

@ApiTags('Moderation')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('moderation')
export class ModerationController {
  constructor(private readonly moderationService: ModerationService) {}

  @Get('reports')
  @ApiOperation({
    summary: 'List reports (platform moderator only)',
    description:
      'Lists reports by status (default open). Only users with platform role moderator can access; community admins are not platform moderators.',
  })
  @ApiOkResponse({ type: ReportListDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiForbiddenResponse({
    type: ApiErrorDto,
    description: 'MODERATOR_REQUIRED for non-moderators.',
  })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async listReports(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListReportsQueryDto,
  ): Promise<ReportListDto> {
    return this.moderationService.listModerationReports(user, query);
  }

  @Get('reports/:id')
  @ApiOperation({
    summary:
      'Get report details and moderation history (platform moderator only)',
  })
  @ApiParam({ name: 'id', description: 'Report id' })
  @ApiOkResponse({ type: ReportDetailDto })
  @ApiForbiddenResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async getReport(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ReportDetailDto> {
    return this.moderationService.getModerationReport(user, id);
  }

  @Patch('reports/:id')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Update report status or take a moderation action (platform moderator only)',
    description:
      'Change status (open, reviewing, resolved, dismissed) and/or take an action: remove_content for posts, stories, and messages, or suspend_user for a reported user or content author. Suspension revokes all sessions and disconnects sockets. Every action is audited and affects the user notification.',
  })
  @ApiParam({ name: 'id', description: 'Report id' })
  @ApiOkResponse({ type: ReportDetailDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiConflictResponse({
    type: ApiErrorDto,
    description:
      'REPORT_ALREADY_CLOSED, USER_NOT_ACTIVE, or REPORT_TARGET_NOT_ACTIONABLE.',
  })
  @ApiForbiddenResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async updateReport(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateReportDto,
  ): Promise<ReportDetailDto> {
    return this.moderationService.updateReport(user, id, dto);
  }
}
