import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { decodeCursor, encodeCursor } from '../common/pagination';
import { OutboxService } from '../events/outbox.service';
import { DatabaseService } from '../infra/database.service';
import type {
  CommunityMemberRecord,
  CommunityRole,
  CommunitySummaryRecord,
  MembershipRequestStatus,
  MembershipRequestWithUserRecord,
} from './communities.types';
import { CommunitiesRepository } from './communities.repository';
import {
  CommunityDto,
  CommunityListDto,
  CommunityMemberDto,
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

function isoString(value: Date | string): string {
  return value instanceof Date
    ? value.toISOString()
    : new Date(value).toISOString();
}

/**
 * Communities and approval-based membership (FR-58 to FR-65).
 *
 * Rules enforced on every read and write:
 * - Any active user creates a community and becomes its owner/admin.
 * - Users request to join; only an owner or admin of the community approves or
 *   rejects a pending request. There is no self-join.
 * - One pending request per user per community; members cannot request again.
 * - Public metadata is visible to signed-in users. The member list and
 *   member-only endpoints are limited to approved members.
 * - Member lists and request lists hide blocked pairs in both directions.
 *   A join request from a user blocked by one admin stays visible to another
 *   admin and can still be approved or rejected.
 * - Only the owner promotes or demotes admins. The owner cannot leave or be
 *   removed until ownership transfer is approved (open SRS decision).
 * - Community content, moderation, and appeals are not part of the approved
 *   requirements yet. See docs/architecture/community-membership.md.
 */
@Injectable()
export class CommunitiesService {
  constructor(
    private readonly repository: CommunitiesRepository,
    private readonly database: DatabaseService,
    private readonly outbox: OutboxService,
  ) {}

  async createCommunity(
    userId: string,
    dto: CreateCommunityDto,
  ): Promise<CommunityDto> {
    const name = dto.name.trim();
    const description = dto.description.trim();
    const category = dto.category.trim();
    const avatarUrl = dto.avatarUrl?.trim() || null;

    try {
      const created = await this.database.withTransaction(async (client) => {
        const owner = await this.repository.findActiveUser(client, userId);
        if (!owner) {
          throw this.userNotFound();
        }

        const community = await this.repository.insertCommunity(client, {
          ownerId: userId,
          name,
          description,
          category,
          avatarUrl,
        });
        await this.repository.insertMember(
          client,
          community.id,
          userId,
          'owner',
        );

        const summary = await this.repository.findCommunityForViewer(
          client,
          community.id,
          userId,
        );
        if (!summary) {
          throw this.communityNotFound();
        }
        const members = await this.repository.listMembers(
          client,
          community.id,
          userId,
        );
        return { summary, members };
      });

      return this.mapCommunityDetail(created.summary, created.members, true);
    } catch (error) {
      if (this.isUniqueViolation(error)) {
        throw new ConflictException({
          code: 'COMMUNITY_NAME_TAKEN',
          message: 'A community with this name already exists',
        });
      }
      throw error;
    }
  }

  async listCommunities(
    viewerId: string,
    query: ListCommunitiesQueryDto,
  ): Promise<CommunityListDto> {
    const limit = query.limit ?? 20;
    const cursor = query.cursor ? decodeCursor(query.cursor) : null;
    const rows = await this.repository.listCommunities(
      viewerId,
      { q: query.q, category: query.category },
      limit,
      cursor,
    );

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page[page.length - 1];

    return {
      items: page.map((row) => this.mapCommunity(row)),
      nextCursor:
        hasMore && last ? encodeCursor(last.created_at, last.id) : null,
    };
  }

  async getCommunity(
    viewerId: string,
    communityId: string,
  ): Promise<CommunityDto> {
    const client = this.database.getPool();
    const summary = await this.repository.findCommunityForViewer(
      client,
      communityId,
      viewerId,
    );
    if (!summary) {
      throw this.communityNotFound();
    }
    const isMember = summary.my_role !== null;
    const isManager = this.isManager(summary.my_role);
    const members = isMember
      ? await this.repository.listMembers(client, communityId, viewerId)
      : undefined;
    return this.mapCommunityDetail(summary, members, isManager);
  }

  async listMembers(
    viewerId: string,
    communityId: string,
  ): Promise<CommunityMemberListDto> {
    const client = this.database.getPool();
    const summary = await this.repository.findCommunityForViewer(
      client,
      communityId,
      viewerId,
    );
    if (!summary) {
      throw this.communityNotFound();
    }
    if (summary.my_role === null) {
      throw this.membershipRequired();
    }
    const members = await this.repository.listMembers(
      client,
      communityId,
      viewerId,
    );
    return { items: members.map((member) => this.mapMember(member)) };
  }

  async updateCommunity(
    userId: string,
    communityId: string,
    dto: UpdateCommunityDto,
  ): Promise<CommunityDto> {
    const hasName = dto.name !== undefined;
    const hasDescription = dto.description !== undefined;
    const hasCategory = dto.category !== undefined;
    const hasAvatar = dto.avatarUrl !== undefined;
    if (!hasName && !hasDescription && !hasCategory && !hasAvatar) {
      throw this.validationError(
        'Provide a name, description, category, or avatarUrl to update',
      );
    }

    try {
      const result = await this.database.withTransaction(async (client) => {
        const community = await this.repository.lockCommunity(
          client,
          communityId,
        );
        if (!community) {
          throw this.communityNotFound();
        }
        const actor = await this.repository.findMember(
          client,
          communityId,
          userId,
        );
        if (!actor) {
          throw this.communityNotFound();
        }
        if (!this.isManager(actor.role)) {
          throw this.communityForbidden(
            'Only the community owner or an admin can update the community',
          );
        }

        const fields: {
          name?: string;
          description?: string;
          category?: string;
          avatarUrl?: string | null;
        } = {};
        if (hasName) {
          fields.name = dto.name!.trim();
        }
        if (hasDescription) {
          fields.description = dto.description!.trim();
        }
        if (hasCategory) {
          fields.category = dto.category!.trim();
        }
        if (hasAvatar) {
          fields.avatarUrl =
            dto.avatarUrl === null ? null : dto.avatarUrl!.trim() || null;
        }
        await this.repository.updateCommunity(client, communityId, fields);

        const summary = await this.repository.findCommunityForViewer(
          client,
          communityId,
          userId,
        );
        if (!summary) {
          throw this.communityNotFound();
        }
        const members = await this.repository.listMembers(
          client,
          communityId,
          userId,
        );
        return { summary, members };
      });

      return this.mapCommunityDetail(result.summary, result.members, true);
    } catch (error) {
      if (this.isUniqueViolation(error)) {
        throw new ConflictException({
          code: 'COMMUNITY_NAME_TAKEN',
          message: 'A community with this name already exists',
        });
      }
      throw error;
    }
  }

  async requestMembership(
    userId: string,
    communityId: string,
  ): Promise<MembershipRequestDto> {
    try {
      return await this.database.withTransaction(async (client) => {
        const community = await this.repository.lockCommunity(
          client,
          communityId,
        );
        if (!community) {
          throw this.communityNotFound();
        }
        const user = await this.repository.findActiveUser(client, userId);
        if (!user) {
          throw this.userNotFound();
        }

        const member = await this.repository.findMember(
          client,
          communityId,
          userId,
        );
        if (member) {
          throw new ConflictException({
            code: 'COMMUNITY_ALREADY_MEMBER',
            message: 'You are already a member of this community',
          });
        }

        const pending = await this.repository.findPendingRequest(
          client,
          communityId,
          userId,
        );
        if (pending) {
          throw new ConflictException({
            code: 'COMMUNITY_REQUEST_PENDING',
            message: 'You already have a pending request for this community',
          });
        }

        const request = await this.repository.insertRequest(
          client,
          communityId,
          userId,
        );

        await this.outbox.record(client, {
          eventType: 'community.membership_requested',
          key: communityId,
          producer: 'communities',
          payload: {
            communityId,
            requestId: request.id,
            userId,
            ownerId: community.owner_id,
          },
        });

        return {
          id: request.id,
          communityId: request.community_id,
          user: {
            id: user.id,
            username: user.username,
            displayName: user.display_name,
            avatarUrl: user.avatar_url,
          },
          status: request.status,
          createdAt: isoString(request.created_at),
          reviewedAt: null,
          reviewedBy: null,
        };
      });
    } catch (error) {
      if (this.isUniqueViolation(error)) {
        throw new ConflictException({
          code: 'COMMUNITY_REQUEST_PENDING',
          message: 'You already have a pending request for this community',
        });
      }
      if (this.isForeignKeyViolation(error)) {
        throw this.communityNotFound();
      }
      throw error;
    }
  }

  async listJoinRequests(
    userId: string,
    communityId: string,
    query: ListJoinRequestsQueryDto,
  ): Promise<MembershipRequestListDto> {
    const client = this.database.getPool();
    const community = await this.repository.findCommunityForViewer(
      client,
      communityId,
      userId,
    );
    if (!community) {
      throw this.communityNotFound();
    }
    if (!this.isManager(community.my_role)) {
      throw this.communityForbidden(
        'Only the community owner or an admin can view join requests',
      );
    }
    const status: MembershipRequestStatus = query.status ?? 'pending';
    const rows = await this.repository.listRequests(
      client,
      communityId,
      userId,
      status,
      query.limit ?? 50,
    );
    return { items: rows.map((row) => this.mapRequest(row)) };
  }

  async approveRequest(
    userId: string,
    requestId: string,
  ): Promise<MembershipRequestDto> {
    return this.reviewRequest(userId, requestId, 'approved');
  }

  async rejectRequest(
    userId: string,
    requestId: string,
  ): Promise<MembershipRequestDto> {
    return this.reviewRequest(userId, requestId, 'rejected');
  }

  async removeMember(
    userId: string,
    communityId: string,
    targetUserId: string,
  ): Promise<CommunityMemberRemovalDto> {
    return this.database.withTransaction(async (client) => {
      const community = await this.repository.lockCommunity(
        client,
        communityId,
      );
      if (!community) {
        throw this.communityNotFound();
      }
      const actor = await this.repository.findMember(
        client,
        communityId,
        userId,
      );
      if (!actor) {
        throw this.communityNotFound();
      }
      const target = await this.repository.findMember(
        client,
        communityId,
        targetUserId,
      );
      if (!target) {
        throw this.communityMemberNotFound();
      }

      const leaving = userId === targetUserId;
      if (leaving) {
        if (actor.role === 'owner') {
          throw new ForbiddenException({
            code: 'COMMUNITY_OWNER_CANNOT_LEAVE',
            message:
              'The owner cannot leave the community until ownership transfer or community deletion is available',
          });
        }
      } else {
        if (!this.isManager(actor.role)) {
          throw this.communityForbidden(
            'Only the community owner or an admin can remove members',
          );
        }
        if (target.role === 'owner') {
          throw this.communityForbidden(
            'The community owner cannot be removed',
          );
        }
        if (actor.role === 'admin' && target.role === 'admin') {
          throw this.communityForbidden('Only the owner can remove an admin');
        }
      }

      const removed = await this.repository.deleteMember(
        client,
        communityId,
        targetUserId,
      );
      if (!removed) {
        throw this.communityMemberNotFound();
      }
      return { communityId, userId: targetUserId, left: leaving };
    });
  }

  async updateMemberRole(
    userId: string,
    communityId: string,
    targetUserId: string,
    dto: UpdateCommunityMemberRoleDto,
  ): Promise<CommunityDto> {
    const result = await this.database.withTransaction(async (client) => {
      const community = await this.repository.lockCommunity(
        client,
        communityId,
      );
      if (!community) {
        throw this.communityNotFound();
      }
      const actor = await this.repository.findMember(
        client,
        communityId,
        userId,
      );
      if (!actor) {
        throw this.communityNotFound();
      }
      if (actor.role !== 'owner') {
        throw this.communityForbidden(
          'Only the community owner can change roles',
        );
      }
      const target = await this.repository.findMember(
        client,
        communityId,
        targetUserId,
      );
      if (!target) {
        throw this.communityMemberNotFound();
      }
      if (target.role === 'owner') {
        throw this.communityForbidden(
          'The community owner role cannot be changed; ownership transfer is not implemented yet',
        );
      }

      await this.repository.updateMemberRole(
        client,
        communityId,
        targetUserId,
        dto.role,
      );
      const summary = await this.repository.findCommunityForViewer(
        client,
        communityId,
        userId,
      );
      if (!summary) {
        throw this.communityNotFound();
      }
      const members = await this.repository.listMembers(
        client,
        communityId,
        userId,
      );
      return { summary, members };
    });

    return this.mapCommunityDetail(result.summary, result.members, true);
  }

  /** Review a pending request: approve inserts the member row atomically. */
  private async reviewRequest(
    userId: string,
    requestId: string,
    decision: 'approved' | 'rejected',
  ): Promise<MembershipRequestDto> {
    return this.database.withTransaction(async (client) => {
      const request = await this.repository.lockRequest(client, requestId);
      if (!request) {
        throw this.requestNotFound();
      }

      const community = await this.repository.lockCommunity(
        client,
        request.community_id,
      );
      if (!community) {
        throw this.requestNotFound();
      }
      const actor = await this.repository.findMember(
        client,
        community.id,
        userId,
      );
      if (!this.isManager(actor?.role ?? null)) {
        // Hide the request from non-admins and outsiders.
        throw this.communityNotFound();
      }

      if (request.status !== 'pending') {
        throw new ConflictException({
          code: 'COMMUNITY_REQUEST_NOT_PENDING',
          message: 'This membership request has already been reviewed',
        });
      }

      if (decision === 'approved') {
        const alreadyMember = await this.repository.findMember(
          client,
          community.id,
          request.user_id,
        );
        if (!alreadyMember) {
          await this.repository.insertMember(
            client,
            community.id,
            request.user_id,
            'member',
          );
        }
      }

      const updated = await this.repository.updateRequestStatus(
        client,
        requestId,
        decision,
        userId,
      );
      if (!updated) {
        throw new ConflictException({
          code: 'COMMUNITY_REQUEST_NOT_PENDING',
          message: 'This membership request has already been reviewed',
        });
      }

      await this.outbox.record(client, {
        eventType:
          decision === 'approved'
            ? 'community.membership_approved'
            : 'community.membership_rejected',
        key: community.id,
        producer: 'communities',
        payload: {
          communityId: community.id,
          requestId,
          userId: request.user_id,
          reviewedBy: userId,
        },
      });

      const reviewed = await this.repository.findRequestById(client, requestId);
      if (!reviewed) {
        throw this.requestNotFound();
      }
      return this.mapRequest(reviewed);
    });
  }

  private isManager(role: CommunityRole | null): boolean {
    return role === 'owner' || role === 'admin';
  }

  private mapCommunity(row: CommunitySummaryRecord): CommunityDto {
    const myRole = row.my_role ?? null;
    let myRequestStatus: MembershipRequestStatus | null = null;
    if (myRole === null) {
      const latest = row.my_request_status ?? null;
      // An "approved" history row after a member left does not describe the
      // current state; the user may request again.
      myRequestStatus =
        latest === 'pending' || latest === 'rejected' || latest === 'cancelled'
          ? latest
          : null;
    }
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      category: row.category,
      avatarUrl: row.avatar_url,
      ownerId: row.owner_id,
      memberCount: Number(row.member_count) || 0,
      myRole,
      myRequestStatus,
      createdAt: isoString(row.created_at),
      updatedAt: isoString(row.updated_at),
    };
  }

  private mapCommunityDetail(
    row: CommunitySummaryRecord,
    members: CommunityMemberRecord[] | undefined,
    includePendingCount: boolean,
  ): CommunityDto {
    return {
      ...this.mapCommunity(row),
      members: members?.map((member) => this.mapMember(member)),
      pendingRequestCount: includePendingCount
        ? Number(row.pending_request_count) || 0
        : null,
    };
  }

  private mapMember(row: CommunityMemberRecord): CommunityMemberDto {
    return {
      id: row.user_id,
      username: row.username,
      displayName: row.display_name,
      avatarUrl: row.avatar_url,
      role: row.role,
      joinedAt: isoString(row.joined_at),
    };
  }

  private mapRequest(
    row: MembershipRequestWithUserRecord,
  ): MembershipRequestDto {
    return {
      id: row.id,
      communityId: row.community_id,
      user: {
        id: row.user_id,
        username: row.username,
        displayName: row.display_name,
        avatarUrl: row.avatar_url,
      },
      status: row.status,
      createdAt: isoString(row.created_at),
      reviewedAt: row.reviewed_at ? isoString(row.reviewed_at) : null,
      reviewedBy: row.reviewed_by,
    };
  }

  private isUniqueViolation(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      (error as { code?: string }).code === '23505'
    );
  }

  private isForeignKeyViolation(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      (error as { code?: string }).code === '23503'
    );
  }

  private validationError(message: string): BadRequestException {
    return new BadRequestException({ code: 'VALIDATION_ERROR', message });
  }

  private communityNotFound(): NotFoundException {
    return new NotFoundException({
      code: 'COMMUNITY_NOT_FOUND',
      message: 'Community not found',
    });
  }

  private communityMemberNotFound(): NotFoundException {
    return new NotFoundException({
      code: 'COMMUNITY_MEMBER_NOT_FOUND',
      message: 'Community member not found',
    });
  }

  private requestNotFound(): NotFoundException {
    return new NotFoundException({
      code: 'COMMUNITY_REQUEST_NOT_FOUND',
      message: 'Membership request not found',
    });
  }

  private userNotFound(): NotFoundException {
    return new NotFoundException({
      code: 'USER_NOT_FOUND',
      message: 'User not found',
    });
  }

  private membershipRequired(): ForbiddenException {
    return new ForbiddenException({
      code: 'COMMUNITY_MEMBERSHIP_REQUIRED',
      message: 'Only approved members can access member-only content',
    });
  }

  private communityForbidden(message: string): ForbiddenException {
    return new ForbiddenException({
      code: 'COMMUNITY_FORBIDDEN',
      message,
    });
  }
}
