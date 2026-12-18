import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CallsService } from './calls.service';
import { CreateCallDto, EndCallDto } from './dto/calls.dto';

@ApiTags('Calls')
@ApiBearerAuth()
@Controller('calls')
@UseGuards(JwtAuthGuard)
export class CallsController {
  constructor(private readonly calls: CallsService) {}

  @Post()
  async createCall(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateCallDto,
  ) {
    return this.calls.createCall(user.id, dto);
  }

  @Get('turn-credentials')
  async turnCredentials(@CurrentUser() user: AuthenticatedUser) {
    return this.calls.getTurnCredentials(user.id);
  }

  @Get(':id')
  async getCall(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.calls.getCall(user.id, id);
  }

  @Post(':id/accept')
  async accept(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.calls.acceptCall(user.id, id);
  }

  @Post(':id/decline')
  async decline(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.calls.declineCall(user.id, id);
  }

  @Post(':id/cancel')
  async cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.calls.cancelCall(user.id, id);
  }

  @Post(':id/end')
  async end(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: EndCallDto,
  ) {
    return this.calls.endCall(user.id, id, dto?.reason);
  }

  @Post(':id/failed')
  async failed(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.calls.endCall(user.id, id, 'failed');
  }
}
