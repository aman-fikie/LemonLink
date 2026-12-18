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
import { CommunitiesService } from './communities.service';
import {
  CommunityDto,
  CommunityListDto,
  CommunityMemberListDto,
  CommunityMemberRemovalDto,
  CreateCommunityDto,
  ListCommunitiesQueryDto,
  ListJoinRequestsQueryDto,
  MembershipRequestDto,
  MembershipRequestListDto,
  UpdateCommunityDto,
  UpdateCommunityMemberRoleDto,
} from './dto/communities.dto';

@ApiTags('Communities')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('communities')
export class CommunitiesController {
  constructor(private readonly communitiesService: CommunitiesService) {}

  @Post()
  @HttpCode(201)
  @ApiOperation({
    summary: 'Create a community',
    description:
      'Creates a community with the signed-in user as owner and first approved member (FR-58).',
  })
  @ApiCreatedResponse({ type: CommunityDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiConflictResponse({
    type: ApiErrorDto,
    description: 'COMMUNITY_NAME_TAKEN when the name is already used.',
  })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async createCommunity(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateCommunityDto,
  ): Promise<CommunityDto> {
    return this.communitiesService.createCommunity(user.id, dto);
  }

  @Get()
  @ApiOperation({
    summary: 'List and search communities',
    description:
      'Returns communities newest first with member count and the viewer membership state. Supports case-insensitive search in name, description, and category.',
  })
  @ApiOkResponse({ type: CommunityListDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async listCommunities(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListCommunitiesQueryDto,
  ): Promise<CommunityListDto> {
    return this.communitiesService.listCommunities(user.id, query);
  }

  @Post('join-requests/:id/approve')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Approve a join request',
    description:
      'Approves a pending membership request and adds the user as a member in one transaction. Only an owner or admin of that community can approve.',
  })
  @ApiParam({ name: 'id', description: 'Membership request id' })
  @ApiOkResponse({ type: MembershipRequestDto })
  @ApiConflictResponse({
    type: ApiErrorDto,
    description: 'COMMUNITY_REQUEST_NOT_PENDING when already reviewed.',
  })
  @ApiForbiddenResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async approveRequest(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<MembershipRequestDto> {
    return this.communitiesService.approveRequest(user.id, id);
  }

  @Post('join-requests/:id/reject')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Reject a join request',
    description:
      'Rejects a pending membership request. Only an owner or admin of that community can reject.',
  })
  @ApiParam({ name: 'id', description: 'Membership request id' })
  @ApiOkResponse({ type: MembershipRequestDto })
  @ApiConflictResponse({
    type: ApiErrorDto,
    description: 'COMMUNITY_REQUEST_NOT_PENDING when already reviewed.',
  })
  @ApiForbiddenResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async rejectRequest(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<MembershipRequestDto> {
    return this.communitiesService.rejectRequest(user.id, id);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get community details',
    description:
      'Returns public community metadata and the viewer membership state. The member list is present only for approved members, and the pending request count only for owners and admins.',
  })
  @ApiParam({ name: 'id', description: 'Community id' })
  @ApiOkResponse({ type: CommunityDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async getCommunity(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CommunityDto> {
    return this.communitiesService.getCommunity(user.id, id);
  }

  @Patch(':id')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Update community details',
    description:
      'Updates name, description, category, or avatar. Only the owner or an admin of the community can update.',
  })
  @ApiParam({ name: 'id', description: 'Community id' })
  @ApiOkResponse({ type: CommunityDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiConflictResponse({
    type: ApiErrorDto,
    description: 'COMMUNITY_NAME_TAKEN when the name is already used.',
  })
  @ApiForbiddenResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async updateCommunity(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCommunityDto,
  ): Promise<CommunityDto> {
    return this.communitiesService.updateCommunity(user.id, id, dto);
  }

  @Get(':id/members')
  @ApiOperation({
    summary: 'List approved members (member-only)',
    description:
      'Returns approved members to an approved member. Blocked pairs are hidden from each other. Non-members get 403 COMMUNITY_MEMBERSHIP_REQUIRED.',
  })
  @ApiParam({ name: 'id', description: 'Community id' })
  @ApiOkResponse({ type: CommunityMemberListDto })
  @ApiForbiddenResponse({
    type: ApiErrorDto,
    description: 'COMMUNITY_MEMBERSHIP_REQUIRED for non-members.',
  })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async listMembers(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CommunityMemberListDto> {
    return this.communitiesService.listMembers(user.id, id);
  }

  @Post(':id/join-requests')
  @HttpCode(201)
  @ApiOperation({
    summary: 'Request membership',
    description:
      'Creates a pending membership request for an active non-member with no pending request. There is no self-join endpoint.',
  })
  @ApiParam({ name: 'id', description: 'Community id' })
  @ApiCreatedResponse({ type: MembershipRequestDto })
  @ApiConflictResponse({
    type: ApiErrorDto,
    description:
      'COMMUNITY_ALREADY_MEMBER or COMMUNITY_REQUEST_PENDING when not allowed.',
  })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async requestMembership(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<MembershipRequestDto> {
    return this.communitiesService.requestMembership(user.id, id);
  }

  @Get(':id/join-requests')
  @ApiOperation({
    summary: 'List join requests',
    description:
      'Lists membership requests by status (default pending). Only an owner or admin of the community can view requests. Requests from users blocked with the viewer are hidden; another admin still sees them.',
  })
  @ApiParam({ name: 'id', description: 'Community id' })
  @ApiOkResponse({ type: MembershipRequestListDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiForbiddenResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async listJoinRequests(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListJoinRequestsQueryDto,
  ): Promise<MembershipRequestListDto> {
    return this.communitiesService.listJoinRequests(user.id, id, query);
  }

  @Delete(':id/members/:userId')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Leave the community or remove a member',
    description:
      'With userId equal to the signed-in user, leaves the community. Owners and admins can remove members: admins remove regular members, the owner removes admins and members. The owner cannot leave or be removed until ownership transfer is approved.',
  })
  @ApiParam({ name: 'id', description: 'Community id' })
  @ApiParam({ name: 'userId', description: 'User id to remove or leave' })
  @ApiOkResponse({ type: CommunityMemberRemovalDto })
  @ApiForbiddenResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async removeMember(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
  ): Promise<CommunityMemberRemovalDto> {
    return this.communitiesService.removeMember(user.id, id, userId);
  }

  @Patch(':id/members/:userId/role')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Promote or demote an admin',
    description:
      'Promotes a member to admin or demotes an admin to member. Only the community owner can change roles.',
  })
  @ApiParam({ name: 'id', description: 'Community id' })
  @ApiParam({ name: 'userId', description: 'Member user id' })
  @ApiOkResponse({ type: CommunityDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiForbiddenResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async updateMemberRole(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() dto: UpdateCommunityMemberRoleDto,
  ): Promise<CommunityDto> {
    return this.communitiesService.updateMemberRole(user.id, id, userId, dto);
  }
}
