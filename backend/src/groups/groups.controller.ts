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
  AddGroupMembersDto,
  CreateGroupDto,
  GroupDto,
  GroupListDto,
  GroupMemberRemovalDto,
  ListGroupsQueryDto,
  UpdateGroupDto,
  UpdateGroupMemberRoleDto,
} from './dto/groups.dto';
import { GroupsService } from './groups.service';

@ApiTags('Group Messaging')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('groups')
export class GroupsController {
  constructor(private readonly groupsService: GroupsService) {}

  @Post()
  @HttpCode(201)
  @ApiOperation({
    summary: 'Create a group conversation',
    description:
      'Creates a group with the signed-in user as owner. Every initial member must be an accepted connection of the creator (FR-31, FR-32). Group membership never creates connections or private messaging permission.',
  })
  @ApiCreatedResponse({ type: GroupDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiForbiddenResponse({
    type: ApiErrorDto,
    description: 'CONNECTION_REQUIRED when a member is not a connection.',
  })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async createGroup(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateGroupDto,
  ): Promise<GroupDto> {
    return this.groupsService.createGroup(user.id, dto);
  }

  @Get()
  @ApiOperation({
    summary: 'List my groups',
    description:
      'Returns active groups of the signed-in user, newest activity first, with the viewer role, active member count, last visible message, and unread count.',
  })
  @ApiOkResponse({ type: GroupListDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async listGroups(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListGroupsQueryDto,
  ): Promise<GroupListDto> {
    return this.groupsService.listGroups(user.id, query);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get group details and members',
    description:
      'Returns one group with its active member list for an active member. Non-members and former members get 404 GROUP_NOT_FOUND.',
  })
  @ApiParam({ name: 'id', description: 'Group conversation id' })
  @ApiOkResponse({ type: GroupDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async getGroup(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<GroupDto> {
    return this.groupsService.getGroup(user.id, id);
  }

  @Patch(':id')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Update group title or avatar',
    description:
      'Updates a group title or avatar URL. Only the owner or an admin can update the group.',
  })
  @ApiParam({ name: 'id', description: 'Group conversation id' })
  @ApiOkResponse({ type: GroupDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiForbiddenResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async updateGroup(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateGroupDto,
  ): Promise<GroupDto> {
    return this.groupsService.updateGroup(user.id, id, dto);
  }

  @Post(':id/members')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Add group members',
    description:
      'Adds members to a group. The actor must be an active owner or admin, and each added user must be an accepted connection of the actor (FR-32, FR-37). Users who are already active members are skipped.',
  })
  @ApiParam({ name: 'id', description: 'Group conversation id' })
  @ApiOkResponse({ type: GroupDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiForbiddenResponse({
    type: ApiErrorDto,
    description: 'CONNECTION_REQUIRED or GROUP_FORBIDDEN.',
  })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async addMembers(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AddGroupMembersDto,
  ): Promise<GroupDto> {
    return this.groupsService.addMembers(user.id, id, dto);
  }

  @Delete(':id/members/:userId')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Remove a member or leave the group',
    description:
      'With userId equal to the signed-in user, leaves the group (FR-36). Admins and the owner can remove members: admins remove regular members, the owner can remove admins and members. The owner cannot be removed or leave until ownership transfer or group deletion is approved.',
  })
  @ApiParam({ name: 'id', description: 'Group conversation id' })
  @ApiParam({ name: 'userId', description: 'User id to remove or leave' })
  @ApiOkResponse({ type: GroupMemberRemovalDto })
  @ApiForbiddenResponse({
    type: ApiErrorDto,
    description:
      'GROUP_FORBIDDEN or GROUP_OWNER_CANNOT_LEAVE when the rule forbids the action.',
  })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async removeMember(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
  ): Promise<GroupMemberRemovalDto> {
    return this.groupsService.removeMember(user.id, id, userId);
  }

  @Patch(':id/members/:userId/role')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Promote or demote an admin',
    description:
      'Promotes a member to admin or demotes an admin to member. Only the group owner can change roles. Ownership transfer is not implemented yet; the owner role cannot be changed.',
  })
  @ApiParam({ name: 'id', description: 'Group conversation id' })
  @ApiParam({ name: 'userId', description: 'Member user id' })
  @ApiOkResponse({ type: GroupDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiForbiddenResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async updateMemberRole(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() dto: UpdateGroupMemberRoleDto,
  ): Promise<GroupDto> {
    return this.groupsService.updateMemberRole(user.id, id, userId, dto);
  }
}
