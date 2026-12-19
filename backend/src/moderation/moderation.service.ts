import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/auth.types';
import { AuthService } from '../auth/auth.service';
import { decodeCursor, encodeCursor } from '../common/pagination';
import { RateLimitService } from '../common/rate-limit.service';
import { OutboxService } from '../events/outbox.service';
import { DatabaseService } from '../infra/database.service';
import { MessagingService } from '../messaging/messaging.service';
import { PostsService } from '../posts/posts.service';
import { RealtimeBus } from '../realtime/realtime.bus';
import { StoriesService } from '../stories/stories.service';
import {
  CreateReportDto,
  ListReportsQueryDto,
  ModerationHistoryDto,
  ReportDetailDto,
  ReportDto,
  ReportListDto,
  ReportUserDto,
  UpdateReportDto,
} from './dto/moderation.dto';
import { ModerationRepository } from './moderation.repository';
import type {
  ModerationActionRecord,
  ReportStatus,
  ReportWithUsersRecord,
} from './moderation.types';

function isoString(value: Date | string | null): string | null {
  if (value === null) return null;
  return value instanceof Date
    ? value.toISOString()
    : new Date(value).toISOString();
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: string }).code === '23505'
  );
}

/**
 * Reporting and platform moderation.
 *
 * Rules from docs/architecture/backend-modules.md section 14 and
 * docs/architecture/security-architecture.md:
 * - Any active user reports users, posts, stories, messages, or communities
 *   that exist and are visible or reachable by the reporter.
 * - Only one open/reviewing report per reporter per target.
 * - Only platform moderators (users.role = 'moderator') list reports, change
 *   status, remove content, or suspend accounts. Community admins are not
 *   platform moderators.
 * - Every moderator action is recorded in moderation_actions.
 * - Suspension revokes all sessions immediately and disconnects live sockets.
 * - Appeals are not defined in the SRS, so no appeal workflow is added.
 */
@Injectable()
export class ModerationService {
  constructor(
    private readonly repository: ModerationRepository,
    private readonly database: DatabaseService,
    private readonly outbox: OutboxService,
    private readonly auth: AuthService,
    private readonly posts: PostsService,
    private readonly stories: StoriesService,
    private readonly messaging: MessagingService,
    private readonly bus: RealtimeBus,
    private readonly rateLimit: RateLimitService,
  ) {}

  async createReport(
    reporterId: string,
    dto: CreateReportDto,
  ): Promise<ReportDto> {
    await this.rateLimit.enforce(`rl:reports:${reporterId}`, 20, 3600);
    if (dto.targetType === 'user' && dto.targetId === reporterId) {
      throw new BadRequestException({
        code: 'REPORT_SELF_NOT_ALLOWED',
        message: 'You cannot report yourself',
      });
    }
    const details = dto.details?.trim() || null;

    try {
      const report = await this.database.withTransaction(async (client) => {
        const target = await this.repository.findReportTarget(
          client,
          reporterId,
          dto.targetType,
          dto.targetId,
        );
        if (!target) {
          throw new NotFoundException({
            code: 'REPORT_TARGET_NOT_FOUND',
            message: 'Report target not found',
          });
        }

        const created = await this.repository.insertReport(client, {
          reporterId,
          targetType: dto.targetType,
          targetId: dto.targetId,
          reason: dto.reason,
          details,
        });

        await this.outbox.record(client, {
          eventType: 'report.created',
          key: `${created.target_type}:${created.target_id}`,
          producer: 'moderation',
          payload: {
            reportId: created.id,
            reporterId,
            targetType: created.target_type,
            targetId: created.target_id,
            reason: created.reason,
          },
        });

        const joined = await this.repository.findReportWithUsers(
          client,
          created.id,
        );
        if (!joined) {
          throw this.reportNotFound();
        }
        return joined;
      });
      return this.mapReport(report);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException({
          code: 'REPORT_ALREADY_OPEN',
          message: 'You already have an open report for this target',
        });
      }
      throw error;
    }
  }

  /** Report submission status tracking for the signed-in reporter only. */
  async listMyReports(
    reporterId: string,
    query: ListReportsQueryDto,
  ): Promise<ReportListDto> {
    const limit = query.limit ?? 20;
    const cursor = query.cursor ? decodeCursor(query.cursor) : null;
    const rows = await this.repository.listReports(
      {
        reporterId,
        status: query.status,
        targetType: query.targetType,
      },
      limit,
      cursor,
    );
    return this.toPage(rows, limit);
  }

  async getMyReport(
    reporterId: string,
    reportId: string,
  ): Promise<ReportDetailDto> {
    const client = this.database.getPool();
    const report = await this.repository.findReportWithUsers(client, reportId);
    if (!report || report.reporter_id !== reporterId) {
      throw this.reportNotFound();
    }
    const history = await this.repository.listActionsForReport(
      client,
      reportId,
    );
    return this.mapDetail(report, history);
  }

  async listModerationReports(
    user: AuthenticatedUser,
    query: ListReportsQueryDto,
  ): Promise<ReportListDto> {
    this.assertModerator(user);
    const limit = query.limit ?? 20;
    const cursor = query.cursor ? decodeCursor(query.cursor) : null;
    const rows = await this.repository.listReports(
      {
        status: query.status ?? 'open',
        targetType: query.targetType,
      },
      limit,
      cursor,
    );
    return this.toPage(rows, limit);
  }

  async getModerationReport(
    user: AuthenticatedUser,
    reportId: string,
  ): Promise<ReportDetailDto> {
    this.assertModerator(user);
    const client = this.database.getPool();
    const report = await this.repository.findReportWithUsers(client, reportId);
    if (!report) {
      throw this.reportNotFound();
    }
    const history = await this.repository.listActionsForReport(
      client,
      reportId,
    );
    return this.mapDetail(report, history);
  }

  async updateReport(
    user: AuthenticatedUser,
    reportId: string,
    dto: UpdateReportDto,
  ): Promise<ReportDetailDto> {
    this.assertModerator(user);
    const action = dto.action ?? 'none';
    if (dto.status === undefined && action === 'none') {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Provide a status or an action',
      });
    }

    const pre = await this.repository.findReportWithUsers(
      this.database.getPool(),
      reportId,
    );
    if (!pre) {
      throw this.reportNotFound();
    }
    if (pre.status === 'resolved' || pre.status === 'dismissed') {
      throw this.reportAlreadyClosed();
    }

    let removedAuthorId: string | null = null;
    let suspendedUserId: string | null = null;

    if (action === 'remove_content') {
      if (
        pre.target_type !== 'post' &&
        pre.target_type !== 'story' &&
        pre.target_type !== 'message'
      ) {
        throw new BadRequestException({
          code: 'MODERATION_ACTION_NOT_ALLOWED',
          message:
            'Content removal applies only to posts, stories, and messages',
        });
      }
      removedAuthorId =
        pre.target_type === 'post'
          ? await this.posts.removePostAsModerator(pre.target_id)
          : pre.target_type === 'story'
            ? await this.stories.removeStoryAsModerator(pre.target_id)
            : await this.messaging.removeMessageAsModerator(pre.target_id);
      if (!removedAuthorId) {
        throw new ConflictException({
          code: 'REPORT_TARGET_NOT_ACTIONABLE',
          message: 'The reported content is already removed or missing',
        });
      }
    }

    if (action === 'suspend_user') {
      if (pre.target_type === 'community') {
        throw new BadRequestException({
          code: 'MODERATION_ACTION_NOT_ALLOWED',
          message: 'Community reports cannot suspend an account',
        });
      }
      suspendedUserId = await this.repository.findTargetAuthor(
        this.database.getPool(),
        pre.target_type,
        pre.target_id,
      );
      if (!suspendedUserId) {
        throw new ConflictException({
          code: 'REPORT_TARGET_NOT_ACTIONABLE',
          message: 'The reported user cannot be found',
        });
      }
      const accountStatus = await this.auth.findAccountStatus(suspendedUserId);
      if (accountStatus !== 'active') {
        throw new ConflictException({
          code: 'USER_NOT_ACTIVE',
          message: 'The account is not active',
        });
      }
    }

    const result = await this.database.withTransaction(async (client) => {
      const locked = await this.repository.lockReport(client, reportId);
      if (!locked) {
        throw this.reportNotFound();
      }
      if (locked.status === 'resolved' || locked.status === 'dismissed') {
        throw this.reportAlreadyClosed();
      }

      const fromStatus = locked.status;
      const toStatus: ReportStatus =
        dto.status ?? (action === 'none' ? fromStatus : 'resolved');

      if (action === 'suspend_user' && suspendedUserId) {
        const suspend = await this.auth.suspendAccountInTransaction(
          client,
          suspendedUserId,
        );
        if (!suspend.suspended) {
          throw new ConflictException({
            code: 'USER_NOT_ACTIVE',
            message: 'The account is not active',
          });
        }
      }

      const note = dto.note?.trim() || undefined;
      if (toStatus !== fromStatus) {
        await this.repository.insertModerationAction(client, {
          reportId,
          moderatorId: user.id,
          action: 'report_status_changed',
          targetType: locked.target_type,
          targetId: locked.target_id,
          fromStatus,
          toStatus,
          details: note ? { note } : {},
        });
      } else if (action === 'none') {
        // Same status with no action: nothing changes.
        const unchanged = await this.repository.findReportWithUsers(
          client,
          reportId,
        );
        if (!unchanged) {
          throw this.reportNotFound();
        }
        return {
          report: unchanged,
          history: await this.repository.listActionsForReport(client, reportId),
          suspendedUserId: null,
          affectedUserId: null,
        };
      }

      if (action === 'remove_content') {
        await this.repository.insertModerationAction(client, {
          reportId,
          moderatorId: user.id,
          action: 'content_removed',
          targetType: locked.target_type,
          targetId: locked.target_id,
          fromStatus,
          toStatus,
          details: {
            authorId: removedAuthorId,
            ...(note ? { note } : {}),
          },
        });
      }

      if (action === 'suspend_user' && suspendedUserId) {
        await this.repository.insertModerationAction(client, {
          reportId,
          moderatorId: user.id,
          action: 'user_suspended',
          targetType: 'user',
          targetId: suspendedUserId,
          fromStatus,
          toStatus,
          details: {
            reportTargetType: locked.target_type,
            reportTargetId: locked.target_id,
            ...(note ? { note } : {}),
          },
        });
      }

      await this.repository.updateReportStatus(
        client,
        reportId,
        toStatus,
        user.id,
      );

      let affectedUserId: string | null = null;
      let eventAction: string | null = null;
      if (action === 'remove_content') {
        affectedUserId = removedAuthorId;
        eventAction = 'content_removed';
      } else if (action === 'suspend_user') {
        affectedUserId = suspendedUserId;
        eventAction = 'user_suspended';
      }
      if (eventAction && affectedUserId) {
        await this.outbox.record(client, {
          eventType: 'moderation.action_taken',
          key: `${locked.target_type}:${locked.target_id}`,
          producer: 'moderation',
          payload: {
            reportId,
            moderatorId: user.id,
            action: eventAction,
            targetType: locked.target_type,
            targetId: locked.target_id,
            affectedUserId,
          },
        });
      }

      const updated = await this.repository.findReportWithUsers(
        client,
        reportId,
      );
      if (!updated) {
        throw this.reportNotFound();
      }
      const history = await this.repository.listActionsForReport(
        client,
        reportId,
      );
      return {
        report: updated,
        history,
        suspendedUserId: action === 'suspend_user' ? suspendedUserId : null,
        affectedUserId,
      };
    });

    if (result.suspendedUserId) {
      this.bus.publish({
        type: 'user.suspended',
        userId: result.suspendedUserId,
      });
    }

    return this.mapDetail(result.report, result.history);
  }

  private assertModerator(user: AuthenticatedUser): void {
    if (user.role !== 'moderator') {
      throw new ForbiddenException({
        code: 'MODERATOR_REQUIRED',
        message: 'Platform moderator role required',
      });
    }
  }

  private toPage(rows: ReportWithUsersRecord[], limit: number): ReportListDto {
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page[page.length - 1];
    return {
      items: page.map((row) => this.mapReport(row)),
      nextCursor:
        hasMore && last ? encodeCursor(last.created_at, last.id) : null,
    };
  }

  private toReporter(row: ReportWithUsersRecord): ReportUserDto {
    return {
      id: row.reporter_id,
      username: row.reporter_username,
      displayName: row.reporter_display_name,
      avatarUrl: row.reporter_avatar_url,
    };
  }

  private mapReport(row: ReportWithUsersRecord): ReportDto {
    return {
      id: row.id,
      reporter: this.toReporter(row),
      targetType: row.target_type,
      targetId: row.target_id,
      reason: row.reason,
      details: row.details,
      status: row.status,
      reviewedBy: row.reviewed_by,
      reviewedAt: isoString(row.reviewed_at),
      createdAt: isoString(row.created_at) ?? new Date().toISOString(),
    };
  }

  private mapDetail(
    row: ReportWithUsersRecord,
    history: ModerationActionRecord[],
  ): ReportDetailDto {
    return {
      ...this.mapReport(row),
      history: history.map((item) => this.mapHistory(item)),
    };
  }

  private mapHistory(item: ModerationActionRecord): ModerationHistoryDto {
    const moderator =
      item.moderator_id && item.moderator_username
        ? {
            id: item.moderator_id,
            username: item.moderator_username,
            displayName: item.moderator_display_name ?? item.moderator_username,
          }
        : null;
    return {
      id: item.id,
      action: item.action,
      moderator,
      targetType: item.target_type,
      targetId: item.target_id,
      fromStatus: item.from_status,
      toStatus: item.to_status,
      details: item.details ?? {},
      createdAt: isoString(item.created_at) ?? new Date().toISOString(),
    };
  }

  private reportNotFound(): NotFoundException {
    return new NotFoundException({
      code: 'REPORT_NOT_FOUND',
      message: 'Report not found',
    });
  }

  private reportAlreadyClosed(): ConflictException {
    return new ConflictException({
      code: 'REPORT_ALREADY_CLOSED',
      message: 'This report has already been closed',
    });
  }
}
