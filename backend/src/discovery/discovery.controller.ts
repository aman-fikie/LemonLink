import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/auth.types';
import { ApiErrorDto } from '../common/dto/api-error.dto';
import { DiscoveryProfileDto, MyQrCodeDto } from './dto/discovery.dto';
import { DiscoverySearchQueryDto } from './dto/discovery.dto';
import { DiscoveryService } from './discovery.service';

@ApiTags('Discovery')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('discovery')
export class DiscoveryController {
  constructor(private readonly discoveryService: DiscoveryService) {}

  @Get('search')
  @ApiOperation({
    summary: 'Search users by username and/or display name',
    description:
      'Returns basic public profile information only. Blocked, suspended, deleted, and the current user are excluded. At least one of q, username, or displayName is required.',
  })
  @ApiQuery({ name: 'q', required: false, type: String })
  @ApiQuery({ name: 'username', required: false, type: String })
  @ApiQuery({ name: 'displayName', required: false, type: String })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiOkResponse({ type: [DiscoveryProfileDto] })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async search(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: DiscoverySearchQueryDto,
  ): Promise<DiscoveryProfileDto[]> {
    return this.discoveryService.search(user.id, query);
  }

  @Get('qr/me')
  @ApiOperation({
    summary: 'Get my profile QR-code payload',
    description:
      'Returns a safe profile URL payload for QR encoding. It contains no sensitive account data.',
  })
  @ApiOkResponse({ type: MyQrCodeDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async myQrCode(@CurrentUser() user: AuthenticatedUser): Promise<MyQrCodeDto> {
    return this.discoveryService.getMyQrCode(user.id);
  }
}
