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
  CreateReportDto,
  ListReportsQueryDto,
  ReportDetailDto,
  ReportDto,
  ReportListDto,
} from './dto/moderation.dto';
import { ModerationService } from './moderation.service';

@ApiTags('Reports')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('reports')
export class ReportsController {
  constructor(private readonly moderationService: ModerationService) {}

  @Post()
  @HttpCode(201)
  @ApiOperation({
    summary: 'Report a user or content',
    description:
      'Reports a user, post, story, message, or community with a confirmed reason (harassment, spam, impersonation, other). The target must exist and be visible or reachable by the reporter. One open or reviewing report per reporter per target.',
  })
  @ApiCreatedResponse({ type: ReportDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiConflictResponse({
    type: ApiErrorDto,
    description: 'REPORT_ALREADY_OPEN for a duplicate active report.',
  })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async createReport(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateReportDto,
  ): Promise<ReportDto> {
    return this.moderationService.createReport(user.id, dto);
  }

  @Get()
  @ApiOperation({
    summary: 'Track my reports',
    description:
      'Returns reports submitted by the signed-in user, newest first, with status tracking.',
  })
  @ApiOkResponse({ type: ReportListDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async listMyReports(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListReportsQueryDto,
  ): Promise<ReportListDto> {
    return this.moderationService.listMyReports(user.id, query);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get one of my reports with status history',
    description: 'Only the reporter can read the report.',
  })
  @ApiParam({ name: 'id', description: 'Report id' })
  @ApiOkResponse({ type: ReportDetailDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async getMyReport(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ReportDetailDto> {
    return this.moderationService.getMyReport(user.id, id);
  }
}
