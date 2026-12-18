import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DbClient } from '../common/database-client';
import { decodeCursor, encodeCursor } from '../common/pagination';
import { ConnectionsService } from '../connections/connections.service';
import { OutboxService } from '../events/outbox.service';
import { DatabaseService } from '../infra/database.service';
import {
  AddGroupMembersDto,
  CreateGroupDto,
  GroupDto,
  GroupListDto,
  GroupMemberDto,
  GroupMemberRemovalDto,
  ListGroupsQueryDto,
  UpdateGroupDto,
  UpdateGroupMemberRoleDto,
} from './dto/groups.dto';
import { GroupsRepository } from './groups.repository';
import { MessagingRepository } from '../messaging/messaging.repository';
import type {
  GroupMemberRecord,
  GroupSummaryRecord,
} from '../messaging/messaging.types';
import { RealtimeBus } from '../realtime/realtime.bus';

function isoString(value: Date | string): string {
  return value instanceof Date
    ? value.toISOString()
    : new Date(value).toISOString();
}

/**
 * Group messaging (FR-31 to FR-38).
 *
 * Rules enforced on every read and write:
 * - Only active members can see, read, or send in a group.
 * - The creator is the owner. Only the owner or an admin can add members,
 *   remove members, or update the group.
 * - Added users must be accepted connections of the actor who adds them.
 * - Only the owner promotes or demotes admins; ownership transfer is not
 *   implemented yet, so the owner cannot leave.
 * - Group membership never creates a connection or private messaging access.
 * - Blocks between members do not remove membership or block group sending;
 *   blocked users' messages are hidden from the viewer (documented current
 *   design, still open in the SRS).
 */
@Injectable()
export class GroupsService {
  constructor(
    private readonly repository: GroupsRepository,
    private readonly messagingRepository: MessagingRepository,
    private readonly connections: ConnectionsService,
    private readonly database: DatabaseService,
    private readonly outbox: OutboxService,
    private readonly bus: RealtimeBus,
  ) {}

  async createGroup(userId: string, dto: CreateGroupDto): Promise<GroupDto> {
    const title = dto.title.trim();
    const avatarUrl = dto.avatarUrl?.trim() || null;
    const memberIds = [...new Set(dto.memberIds)].filter((id) => id !== userId);
    if (memberIds.length === 0) {
      throw this.validationError('Select at least one connection');
    }

    const result = await this.database.withTransaction(async (client) => {
      for (const memberId of memberIds) {
        const user = await this.messagingRepository.findActiveUser(
          client,
          memberId,
        );
        if (!user) {
          throw this.userNotFound();
        }
        const connected = await this.connections.findInTransaction(
          client,
          userId,
          memberId,
        );
        if (!connected) {
          throw this.connectionRequired();
        }
      }

      const conversation = await this.repository.insertGroupConversation(
        client,
        { createdBy: userId, title, avatarUrl },
      );
      await this.repository.insertMemberWithRole(
        client,
        conversation.id,
        userId,
        'owner',
      );
      for (const memberId of memberIds) {
        await this.repository.insertMemberWithRole(
          client,
          conversation.id,
          memberId,
          'member',
        );
      }

      const allMemberIds = [userId, ...memberIds];
      await this.outbox.record(client, {
        eventType: 'group.created',
        key: conversation.id,
        producer: 'groups',
        payload: {
          groupId: conversation.id,
          conversationId: conversation.id,
          creatorId: userId,
          memberIds: allMemberIds,
        },
      });

      const detail = await this.loadGroupDetail(
        client,
        userId,
        conversation.id,
      );
      return { detail, memberIds: allMemberIds };
    });

    this.bus.publish({
      type: 'group.created',
      conversationId: result.detail.id,
      memberIds: result.memberIds,
    });
    return result.detail;
  }

  async listGroups(
    userId: string,
    query: ListGroupsQueryDto,
  ): Promise<GroupListDto> {
    const limit = query.limit ?? 20;
    const cursor = query.cursor ? decodeCursor(query.cursor) : null;
    const rows = await this.repository.listGroupsForUser(userId, limit, cursor);

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page[page.length - 1];

    return {
      items: page.map((row) => this.mapSummary(row)),
      nextCursor:
        hasMore && last ? encodeCursor(last.updated_at, last.id) : null,
    };
  }

  async getGroup(userId: string, groupId: string): Promise<GroupDto> {
    const client = this.database.getPool();
    return this.loadGroupDetail(client, userId, groupId);
  }

  async updateGroup(
    userId: string,
    groupId: string,
    dto: UpdateGroupDto,
  ): Promise<GroupDto> {
    const hasTitle = dto.title !== undefined;
    const hasAvatar = dto.avatarUrl !== undefined;
    if (!hasTitle && !hasAvatar) {
      throw this.validationError('Provide a title or avatarUrl to update');
    }

    const result = await this.database.withTransaction(async (client) => {
      await this.lockGroupForActor(client, groupId, userId, true);
      const fields: { title?: string; avatarUrl?: string | null } = {};
      if (hasTitle) {
        fields.title = dto.title!.trim();
      }
      if (hasAvatar) {
        fields.avatarUrl =
          dto.avatarUrl === null ? null : dto.avatarUrl!.trim() || null;
      }
      await this.repository.updateConversationFields(client, groupId, fields);
      const detail = await this.loadGroupDetail(client, userId, groupId);
      const memberIds = await this.messagingRepository.findActiveMemberIds(
        client,
        groupId,
      );
      return { detail, memberIds };
    });

    this.bus.publish({
      type: 'conversation.updated',
      conversationId: groupId,
      userIds: result.memberIds,
    });
    return result.detail;
  }

  async addMembers(
    userId: string,
    groupId: string,
    dto: AddGroupMembersDto,
  ): Promise<GroupDto> {
    const uniqueIds = [...new Set(dto.userIds)];
    const result = await this.database.withTransaction(async (client) => {
      await this.lockGroupForActor(client, groupId, userId, true);

      const activeMembers = await this.repository.listActiveMembers(
        client,
        groupId,
      );
      const activeIds = new Set(activeMembers.map((member) => member.user_id));
      const toAdd = uniqueIds.filter((id) => !activeIds.has(id));

      // Validate every candidate before writing any membership row.
      for (const candidateId of toAdd) {
        const user = await this.messagingRepository.findActiveUser(
          client,
          candidateId,
        );
        if (!user) {
          throw this.userNotFound();
        }
        const connected = await this.connections.findInTransaction(
          client,
          userId,
          candidateId,
        );
        if (!connected) {
          throw this.connectionRequired();
        }
      }

      const addedIds: string[] = [];
      for (const candidateId of toAdd) {
        const inserted = await this.repository.insertMemberWithRole(
          client,
          groupId,
          candidateId,
          'member',
        );
        if (inserted) {
          addedIds.push(candidateId);
        }
      }

      const allMemberIds = await this.messagingRepository.findActiveMemberIds(
        client,
        groupId,
      );
      if (addedIds.length > 0) {
        await this.outbox.record(client, {
          eventType: 'group.member_added',
          key: groupId,
          producer: 'groups',
          payload: {
            groupId,
            conversationId: groupId,
            actorId: userId,
            memberIds: addedIds,
          },
        });
      }

      const detail = await this.loadGroupDetail(client, userId, groupId);
      const addedMembers = (detail.members ?? []).filter((member) =>
        addedIds.includes(member.id),
      );
      return { detail, allMemberIds, addedIds, addedMembers };
    });

    if (result.addedIds.length > 0) {
      for (const member of result.addedMembers) {
        this.bus.publish({
          type: 'group.member_added',
          conversationId: groupId,
          member,
          memberIds: result.allMemberIds,
        });
      }
    }
    return result.detail;
  }

  async removeMember(
    userId: string,
    groupId: string,
    targetUserId: string,
  ): Promise<GroupMemberRemovalDto> {
    const result = await this.database.withTransaction(async (client) => {
      const conversation = await this.messagingRepository.lockConversation(
        client,
        groupId,
      );
      if (!conversation || conversation.type !== 'group') {
        throw this.groupNotFound();
      }
      const actor = await this.messagingRepository.findActiveMember(
        client,
        groupId,
        userId,
      );
      if (!actor) {
        throw this.groupNotFound();
      }
      const target = await this.messagingRepository.findActiveMember(
        client,
        groupId,
        targetUserId,
      );
      if (!target) {
        throw this.groupMemberNotFound();
      }

      const leaving = userId === targetUserId;
      if (leaving) {
        if (actor.role === 'owner') {
          throw new ForbiddenException({
            code: 'GROUP_OWNER_CANNOT_LEAVE',
            message:
              'The owner cannot leave the group until ownership transfer or group deletion is available',
          });
        }
      } else {
        if (actor.role !== 'owner' && actor.role !== 'admin') {
          throw this.groupForbidden(
            'Only the group owner or an admin can remove members',
          );
        }
        if (target.role === 'owner') {
          throw this.groupForbidden('The group owner cannot be removed');
        }
        if (actor.role === 'admin' && target.role === 'admin') {
          throw this.groupForbidden('Only the owner can remove an admin');
        }
      }

      const updated = await this.repository.setMemberLeft(
        client,
        groupId,
        targetUserId,
      );
      if (!updated) {
        throw this.groupMemberNotFound();
      }

      const remainingMemberIds =
        await this.messagingRepository.findActiveMemberIds(client, groupId);
      await this.outbox.record(client, {
        eventType: 'group.member_removed',
        key: groupId,
        producer: 'groups',
        payload: {
          groupId,
          conversationId: groupId,
          actorId: userId,
          userId: targetUserId,
          reason: leaving ? 'left' : 'removed',
        },
      });
      return { remainingMemberIds, leaving };
    });

    this.bus.publish({
      type: 'group.member_removed',
      conversationId: groupId,
      userId: targetUserId,
      memberIds: result.remainingMemberIds,
    });
    return {
      conversationId: groupId,
      userId: targetUserId,
      left: result.leaving,
    };
  }

  async updateMemberRole(
    userId: string,
    groupId: string,
    targetUserId: string,
    dto: UpdateGroupMemberRoleDto,
  ): Promise<GroupDto> {
    const result = await this.database.withTransaction(async (client) => {
      const conversation = await this.messagingRepository.lockConversation(
        client,
        groupId,
      );
      if (!conversation || conversation.type !== 'group') {
        throw this.groupNotFound();
      }
      const actor = await this.messagingRepository.findActiveMember(
        client,
        groupId,
        userId,
      );
      if (!actor) {
        throw this.groupNotFound();
      }
      if (actor.role !== 'owner') {
        throw this.groupForbidden('Only the group owner can change roles');
      }
      const target = await this.messagingRepository.findActiveMember(
        client,
        groupId,
        targetUserId,
      );
      if (!target) {
        throw this.groupMemberNotFound();
      }
      if (target.role === 'owner') {
        throw this.groupForbidden(
          'The group owner role cannot be changed; ownership transfer is not implemented yet',
        );
      }
      await this.repository.setMemberRole(
        client,
        groupId,
        targetUserId,
        dto.role,
      );
      const detail = await this.loadGroupDetail(client, userId, groupId);
      const memberIds = await this.messagingRepository.findActiveMemberIds(
        client,
        groupId,
      );
      return { detail, memberIds };
    });

    this.bus.publish({
      type: 'conversation.updated',
      conversationId: groupId,
      userIds: result.memberIds,
    });
    return result.detail;
  }

  /**
   * Lock a group row and require an active member that can manage it. When
   * [managerRequired] is true the actor must be owner or admin.
   */
  private async lockGroupForActor(
    client: DbClient,
    groupId: string,
    userId: string,
    managerRequired: boolean,
  ): Promise<void> {
    const conversation = await this.messagingRepository.lockConversation(
      client,
      groupId,
    );
    if (!conversation || conversation.type !== 'group') {
      throw this.groupNotFound();
    }
    const member = await this.messagingRepository.findActiveMember(
      client,
      groupId,
      userId,
    );
    if (!member) {
      throw this.groupNotFound();
    }
    if (managerRequired && member.role !== 'owner' && member.role !== 'admin') {
      throw this.groupForbidden(
        'Only the group owner or an admin can manage members',
      );
    }
  }

  private async loadGroupDetail(
    client: DbClient,
    viewerId: string,
    groupId: string,
  ): Promise<GroupDto> {
    const summary = await this.repository.findGroupSummary(
      client,
      viewerId,
      groupId,
    );
    if (!summary) {
      throw this.groupNotFound();
    }
    const members = await this.repository.listActiveMembers(client, groupId);
    return {
      ...this.mapSummary(summary),
      members: members.map((member) => this.mapMember(member)),
    };
  }

  private mapSummary(row: GroupSummaryRecord): GroupDto {
    const hasLastMessage =
      row.last_message_id !== null && row.last_message_id !== undefined;
    return {
      id: row.id,
      type: 'group',
      title: row.title ?? '',
      avatarUrl: row.avatar_url,
      createdBy: row.created_by,
      myRole: row.my_role,
      memberCount: Number(row.member_count) || 0,
      lastMessage: hasLastMessage
        ? {
            id: row.last_message_id as string,
            body: row.last_message_deleted_at ? null : row.last_message_body,
            senderId: row.last_message_sender_id ?? '',
            createdAt: isoString(row.last_message_created_at ?? row.updated_at),
            deleted: row.last_message_deleted_at !== null,
          }
        : null,
      unreadCount: Number(row.unread_count) || 0,
      createdAt: isoString(row.created_at),
      updatedAt: isoString(row.updated_at),
    };
  }

  private mapMember(row: GroupMemberRecord): GroupMemberDto {
    return {
      id: row.user_id,
      username: row.username,
      displayName: row.display_name,
      avatarUrl: row.avatar_url,
      role: row.role,
      joinedAt: isoString(row.joined_at),
    };
  }

  private validationError(message: string): BadRequestException {
    return new BadRequestException({ code: 'VALIDATION_ERROR', message });
  }

  private groupNotFound(): NotFoundException {
    return new NotFoundException({
      code: 'GROUP_NOT_FOUND',
      message: 'Group not found',
    });
  }

  private groupMemberNotFound(): NotFoundException {
    return new NotFoundException({
      code: 'GROUP_MEMBER_NOT_FOUND',
      message: 'Group member not found',
    });
  }

  private userNotFound(): NotFoundException {
    return new NotFoundException({
      code: 'USER_NOT_FOUND',
      message: 'User not found',
    });
  }

  private connectionRequired(): ForbiddenException {
    return new ForbiddenException({
      code: 'CONNECTION_REQUIRED',
      message: 'Group members must be accepted connections of the actor',
    });
  }

  private groupForbidden(message: string): ForbiddenException {
    return new ForbiddenException({ code: 'GROUP_FORBIDDEN', message });
  }
}
