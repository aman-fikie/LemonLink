import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { defaultVisibilityForDateOfBirth } from '../auth/age.util';
import { DatabaseService } from '../infra/database.service';
import { RateLimitService } from '../common/rate-limit.service';
import { MediaService } from '../media/media.service';
import { OutboxService } from '../events/outbox.service';
import {
  CreateStoryDto,
  StoryAuthorDto,
  StoryDto,
  StoryFeedDto,
  StoryGroupDto,
} from './dto/stories.dto';
import { StoriesRepository } from './stories.repository';
import type { StoryWithAuthorRecord } from './stories.types';
import { StoryCacheService } from './story-cache.service';

const STORY_MEDIA_URL_PATTERN =
  /^\/media\/stories\/[A-Za-z0-9-]+\.(jpg|png|webp)$/;
const STORY_CAPTION_MAX_LENGTH = 300;
const CLEANUP_BATCH_SIZE = 100;
const CLEANUP_MAX_BATCHES = 20;

export interface StoriesCleanupResult {
  expired: number;
  failed: number;
}

interface CleanupStoryOutcome {
  marked: boolean;
  failed: boolean;
  authorId?: string;
}

function isoString(value: Date | string): string {
  return value instanceof Date
    ? value.toISOString()
    : new Date(value).toISOString();
}

@Injectable()
export class StoriesService {
  constructor(
    private readonly repository: StoriesRepository,
    private readonly database: DatabaseService,
    private readonly outbox: OutboxService,
    private readonly media: MediaService,
    private readonly cache: StoryCacheService,
    private readonly rateLimit: RateLimitService,
  ) {}

  async createStory(userId: string, dto: CreateStoryDto): Promise<StoryDto> {
    const caption = (dto.caption ?? '').trim();
    const mediaUrl = this.normalizeMediaUrl(dto.mediaUrl);
    if (caption.length > STORY_CAPTION_MAX_LENGTH) {
      throw this.validationError('Story caption is too long');
    }
    if (caption.length === 0 && mediaUrl === null) {
      throw this.validationError('Story needs a caption or media');
    }

    const result = await this.database.withTransaction(async (client) => {
      const author = await this.repository.findActiveUser(client, userId);
      if (!author) {
        throw this.userNotFound();
      }
      const visibility =
        dto.visibility ?? defaultVisibilityForDateOfBirth(author.date_of_birth);

      const created = await this.repository.insertStory(client, {
        authorId: userId,
        caption: caption.length > 0 ? caption : null,
        mediaUrl,
        visibility,
      });

      await this.outbox.record(client, {
        eventType: 'story.created',
        key: created.id,
        producer: 'stories',
        payload: {
          storyId: created.id,
          authorId: userId,
          visibility,
        },
      });

      const story = await this.repository.findVisibleStoryById(
        client,
        created.id,
        userId,
      );
      if (!story) {
        throw this.storyNotFound();
      }
      return story;
    });

    await this.invalidateForAuthors([userId]);
    return this.toDto(result);
  }

  async listStories(viewerId: string): Promise<StoryFeedDto> {
    return this.cache.wrap(viewerId, async () => {
      const rows = await this.repository.listVisibleStories(viewerId);
      let earliestExpiry: Date | string | null = null;
      for (const row of rows) {
        const time = new Date(row.expires_at).getTime();
        if (!Number.isFinite(time)) {
          continue;
        }
        if (
          earliestExpiry === null ||
          time < new Date(earliestExpiry).getTime()
        ) {
          earliestExpiry = row.expires_at;
        }
      }
      return {
        value: { groups: this.groupStories(rows, viewerId) },
        earliestExpiry,
      };
    });
  }

  async deleteStory(userId: string, storyId: string): Promise<void> {
    const existing = await this.repository.findVisibleStoryById(
      this.database.getPool(),
      storyId,
      userId,
    );
    if (!existing) {
      throw this.storyNotFound();
    }
    if (existing.author_id !== userId) {
      throw this.forbidden();
    }

    await this.database.withTransaction(async (client) => {
      const removed = await this.repository.softDeleteStory(
        client,
        storyId,
        userId,
      );
      if (!removed) {
        throw this.storyNotFound();
      }
      await this.outbox.record(client, {
        eventType: 'story.deleted',
        key: storyId,
        producer: 'stories',
        payload: {
          storyId,
          authorId: userId,
        },
      });
    });

    await this.media.deleteStoryMedia(existing.media_url);
    await this.invalidateForAuthors([userId]);
  }

  /**
   * Platform moderator removal through the moderation path. Soft-deletes any
   * non-deleted story, records the audit event, and deletes managed media.
   * Returns the author id, or null when the story is missing or already gone.
   */
  async removeStoryAsModerator(storyId: string): Promise<string | null> {
    const removed = await this.database.withTransaction(async (client) => {
      const existing = await this.repository.findStoryForModeration(
        client,
        storyId,
      );
      if (!existing || existing.deleted_at) {
        return null;
      }
      const deleted = await this.repository.softDeleteByModerator(
        client,
        storyId,
      );
      if (!deleted) {
        return null;
      }
      await this.outbox.record(client, {
        eventType: 'story.deleted',
        key: storyId,
        producer: 'stories',
        payload: {
          storyId,
          authorId: deleted.author_id,
          moderated: true,
        },
      });
      return deleted;
    });
    if (!removed) {
      return null;
    }
    await this.media.deleteStoryMedia(removed.media_url);
    await this.invalidateForAuthors([removed.author_id]);
    return removed.author_id;
  }

  async uploadMedia(
    userId: string,
    file: Express.Multer.File | undefined,
  ): Promise<string> {
    await this.rateLimit.enforce(`rl:media:${userId}`, 30, 3600);
    const author = await this.repository.findActiveUser(
      this.database.getPool(),
      userId,
    );
    if (!author) {
      throw this.userNotFound();
    }
    if (!file?.buffer) {
      throw this.validationError('media file is required');
    }
    return this.media.saveStoryMedia(file.buffer);
  }

  /**
   * Expire stories whose 24 hours have passed. Media is deleted before the
   * row is marked deleted, inside a row lock. If media deletion or the
   * transaction fails, the row stays eligible and the next run retries it.
   */
  async cleanupExpiredStories(): Promise<StoriesCleanupResult> {
    let expired = 0;
    let failed = 0;
    let batches = 0;
    const authors = new Set<string>();

    while (batches < CLEANUP_MAX_BATCHES) {
      batches += 1;
      const rows = await this.repository.listExpiredStories(CLEANUP_BATCH_SIZE);
      if (rows.length === 0) {
        break;
      }

      let markedInBatch = 0;
      for (const row of rows) {
        const outcome = await this.cleanupExpiredStory(row.id);
        if (outcome.marked) {
          expired += 1;
          markedInBatch += 1;
          if (outcome.authorId) {
            authors.add(outcome.authorId);
          }
        } else if (outcome.failed) {
          failed += 1;
        }
      }

      if (markedInBatch === 0 || rows.length < CLEANUP_BATCH_SIZE) {
        break;
      }
    }

    if (expired > 0) {
      await this.invalidateForAuthors([...authors]);
    }
    return { expired, failed };
  }

  private async cleanupExpiredStory(
    storyId: string,
  ): Promise<CleanupStoryOutcome> {
    return this.database.withTransaction(async (client) => {
      const locked = await this.repository.lockExpiredStory(client, storyId);
      if (!locked) {
        return { marked: false, failed: false };
      }

      const mediaRemoved = await this.media.deleteStoryMedia(locked.media_url);
      if (!mediaRemoved) {
        return { marked: false, failed: true };
      }

      const updated = await this.repository.markStoryExpired(client, storyId);
      if (!updated) {
        return { marked: false, failed: false };
      }

      await this.outbox.record(client, {
        eventType: 'story.expired',
        key: storyId,
        producer: 'stories',
        payload: {
          storyId,
          authorId: locked.author_id,
        },
      });
      return { marked: true, failed: false, authorId: locked.author_id };
    });
  }

  private groupStories(
    rows: StoryWithAuthorRecord[],
    viewerId: string,
  ): StoryGroupDto[] {
    const byAuthor = new Map<string, StoryWithAuthorRecord[]>();
    for (const row of rows) {
      const list = byAuthor.get(row.author_id);
      if (list) {
        list.push(row);
      } else {
        byAuthor.set(row.author_id, [row]);
      }
    }

    const groups: StoryGroupDto[] = [...byAuthor.entries()].map(
      ([, stories]) => ({
        author: this.toAuthorDto(stories[0]),
        stories: stories.map((story) => this.toDto(story)),
      }),
    );

    const ownIndex = groups.findIndex((group) => group.author.id === viewerId);
    if (ownIndex > 0) {
      const [own] = groups.splice(ownIndex, 1);
      groups.unshift(own);
    }
    return groups;
  }

  private normalizeMediaUrl(raw: string | null | undefined): string | null {
    const value = raw?.trim() || null;
    if (value === null) {
      return null;
    }
    if (!STORY_MEDIA_URL_PATTERN.test(value)) {
      throw this.validationError('mediaUrl is not valid');
    }
    return value;
  }

  private async invalidateForAuthors(authorIds: string[]): Promise<void> {
    const uniqueAuthors = [...new Set(authorIds)].filter(Boolean);
    try {
      const connected = await Promise.all(
        uniqueAuthors.map((id) => this.repository.listConnectedUserIds(id)),
      );
      await this.cache.invalidateUsers([...uniqueAuthors, ...connected.flat()]);
    } catch {
      // Cache invalidation is best-effort; the TTL bounds stale entries.
    }
  }

  private toAuthorDto(row: StoryWithAuthorRecord): StoryAuthorDto {
    return {
      id: row.author_id,
      username: row.author_username,
      displayName: row.author_display_name,
      avatarUrl: row.author_avatar_url,
    };
  }

  private toDto(row: StoryWithAuthorRecord): StoryDto {
    return {
      id: row.id,
      author: this.toAuthorDto(row),
      caption: row.caption,
      mediaUrl: row.media_url,
      visibility: row.visibility,
      createdAt: isoString(row.created_at),
      expiresAt: isoString(row.expires_at),
    };
  }

  private validationError(message: string): BadRequestException {
    return new BadRequestException({ code: 'VALIDATION_ERROR', message });
  }

  private userNotFound(): NotFoundException {
    return new NotFoundException({
      code: 'USER_NOT_FOUND',
      message: 'User not found',
    });
  }

  private storyNotFound(): NotFoundException {
    return new NotFoundException({
      code: 'STORY_NOT_FOUND',
      message: 'Story not found',
    });
  }

  private forbidden(): ForbiddenException {
    return new ForbiddenException({
      code: 'STORY_FORBIDDEN',
      message: 'You cannot manage this story',
    });
  }
}
