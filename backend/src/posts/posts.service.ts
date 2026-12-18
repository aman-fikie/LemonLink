import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { decodeCursor, encodeCursor } from '../common/pagination';
import { OutboxService } from '../events/outbox.service';
import { DatabaseService } from '../infra/database.service';
import { MediaService } from '../media/media.service';
import {
  CreatePostDto,
  PostDto,
  PostPageDto,
  UpdatePostDto,
} from './dto/posts.dto';
import { FeedCacheService } from './feed-cache.service';
import { PostsRepository } from './posts.repository';
import type { PostWithAuthorRecord } from './posts.types';

const POST_MEDIA_URL_PATTERN =
  /^\/media\/posts\/[A-Za-z0-9-]+\.(jpg|png|webp)$/;

function isoString(value: Date | string): string {
  return value instanceof Date
    ? value.toISOString()
    : new Date(value).toISOString();
}

@Injectable()
export class PostsService {
  constructor(
    private readonly repository: PostsRepository,
    private readonly database: DatabaseService,
    private readonly outbox: OutboxService,
    private readonly media: MediaService,
    private readonly feedCache: FeedCacheService,
  ) {}

  async createPost(userId: string, dto: CreatePostDto): Promise<PostDto> {
    const body = (dto.body ?? '').trim();
    const mediaUrl = this.normalizeMediaUrl(dto.mediaUrl);
    const visibility = dto.visibility ?? 'public';

    if (body.length === 0 && mediaUrl === null) {
      throw this.validationError('Post needs text or media');
    }
    if (body.length > 5000) {
      throw this.validationError('Post body is too long');
    }

    const result = await this.database.withTransaction(async (client) => {
      const author = await this.repository.findActiveUser(client, userId);
      if (!author) {
        throw this.userNotFound();
      }

      const created = await this.repository.insertPost(client, {
        authorId: userId,
        body,
        mediaUrl,
        visibility,
      });

      await this.outbox.record(client, {
        eventType: 'post.created',
        key: created.id,
        producer: 'posts',
        payload: {
          postId: created.id,
          authorId: userId,
          visibility,
        },
      });

      const post = await this.repository.findPostById(
        client,
        created.id,
        userId,
      );
      if (!post) {
        throw this.postNotFound();
      }
      return post;
    });

    await this.invalidateFeedsForAuthors([userId]);
    return this.toDto(result);
  }

  async getPost(userId: string, postId: string): Promise<PostDto> {
    const post = await this.repository.findPostById(
      this.database.getPool(),
      postId,
      userId,
    );
    if (!post) {
      throw this.postNotFound();
    }
    return this.toDto(post);
  }

  async updatePost(
    userId: string,
    postId: string,
    dto: UpdatePostDto,
  ): Promise<PostDto> {
    const existing = await this.repository.findPostById(
      this.database.getPool(),
      postId,
      userId,
    );
    if (!existing) {
      throw this.postNotFound();
    }
    if (existing.author_id !== userId) {
      throw this.forbidden();
    }

    const hasBody = dto.body !== undefined;
    const hasMedia = dto.mediaUrl !== undefined;
    const hasVisibility = dto.visibility !== undefined;
    if (!hasBody && !hasMedia && !hasVisibility) {
      throw this.validationError('Provide a field to update');
    }

    const body = hasBody ? (dto.body ?? '').trim() : existing.body;
    const mediaUrl = hasMedia
      ? this.normalizeMediaUrl(dto.mediaUrl)
      : existing.media_url;
    const visibility = hasVisibility
      ? (dto.visibility ?? existing.visibility)
      : existing.visibility;

    if (body.length === 0 && mediaUrl === null) {
      throw this.validationError('Post needs text or media');
    }
    if (body.length > 5000) {
      throw this.validationError('Post body is too long');
    }

    const result = await this.database.withTransaction(async (client) => {
      const updated = await this.repository.updatePost(client, postId, userId, {
        body,
        mediaUrl,
        visibility,
      });
      if (!updated) {
        throw this.postNotFound();
      }

      await this.outbox.record(client, {
        eventType: 'post.updated',
        key: postId,
        producer: 'posts',
        payload: {
          postId,
          authorId: userId,
          visibility,
        },
      });

      const post = await this.repository.findPostById(client, postId, userId);
      if (!post) {
        throw this.postNotFound();
      }
      return post;
    });

    if (hasMedia && existing.media_url && existing.media_url !== mediaUrl) {
      await this.media.deletePostMedia(existing.media_url);
    }
    await this.invalidateFeedsForAuthors([userId]);
    return this.toDto(result);
  }

  async deletePost(userId: string, postId: string): Promise<void> {
    const existing = await this.repository.findPostById(
      this.database.getPool(),
      postId,
      userId,
    );
    if (!existing) {
      throw this.postNotFound();
    }
    if (existing.author_id !== userId) {
      throw this.forbidden();
    }

    await this.database.withTransaction(async (client) => {
      const removed = await this.repository.softDelete(client, postId, userId);
      if (!removed) {
        throw this.postNotFound();
      }
      await this.outbox.record(client, {
        eventType: 'post.deleted',
        key: postId,
        producer: 'posts',
        payload: {
          postId,
          authorId: userId,
        },
      });
    });

    await this.media.deletePostMedia(existing.media_url);
    await this.invalidateFeedsForAuthors([userId]);
  }

  /** Visible feed for GET /posts: public posts plus connections-only posts from connections. */
  async listFeed(
    userId: string,
    limit: number,
    cursor: string | null,
  ): Promise<PostPageDto> {
    const decoded = cursor ? decodeCursor(cursor) : null;
    const rows = await this.repository.listFeed(userId, limit, decoded);
    return this.toPage(rows, limit);
  }

  /** Connections feed for GET /feed, cached per viewer in Redis. */
  async listConnectionsFeed(
    userId: string,
    limit: number,
    cursor: string | null,
  ): Promise<PostPageDto> {
    const decoded = cursor ? decodeCursor(cursor) : null;
    return this.feedCache.wrap(userId, cursor, limit, async () => {
      const rows = await this.repository.listConnectionsFeed(
        userId,
        limit,
        decoded,
      );
      return this.toPage(rows, limit);
    });
  }

  /** Posts visible to the viewer on one author's profile. */
  async listUserPosts(
    viewerId: string,
    authorId: string,
    limit: number,
    cursor: string | null,
  ): Promise<PostPageDto> {
    const pool = this.database.getPool();
    const author = await this.repository.findActiveUser(pool, authorId);
    if (
      !author ||
      (await this.repository.isBlocked(pool, viewerId, authorId))
    ) {
      throw new NotFoundException({
        code: 'USER_NOT_FOUND',
        message: 'User not found',
      });
    }
    const decoded = cursor ? decodeCursor(cursor) : null;
    const rows = await this.repository.listUserPosts(
      viewerId,
      authorId,
      limit,
      decoded,
    );
    return this.toPage(rows, limit);
  }

  async uploadMedia(
    userId: string,
    file: Express.Multer.File | undefined,
  ): Promise<string> {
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
    return this.media.savePostMedia(file.buffer);
  }

  private toPage(rows: PostWithAuthorRecord[], limit: number): PostPageDto {
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page[page.length - 1];

    return {
      items: page.map((row) => this.toDto(row)),
      nextCursor:
        hasMore && last ? encodeCursor(last.created_at, last.id) : null,
    };
  }

  private normalizeMediaUrl(raw: string | null | undefined): string | null {
    const value = raw?.trim() || null;
    if (value === null) {
      return null;
    }
    if (!POST_MEDIA_URL_PATTERN.test(value)) {
      throw this.validationError('mediaUrl is not valid');
    }
    return value;
  }

  private async invalidateFeedsForAuthors(authorIds: string[]): Promise<void> {
    try {
      const connected = await Promise.all(
        authorIds.map((id) => this.repository.listConnectedUserIds(id)),
      );
      await this.feedCache.invalidateUsers([...authorIds, ...connected.flat()]);
    } catch {
      // Cache invalidation is best-effort; the TTL bounds stale entries.
    }
  }

  private toDto(row: PostWithAuthorRecord): PostDto {
    return {
      id: row.id,
      author: {
        id: row.author_id,
        username: row.author_username,
        displayName: row.author_display_name,
        avatarUrl: row.author_avatar_url,
      },
      body: row.body,
      mediaUrl: row.media_url,
      visibility: row.visibility,
      createdAt: isoString(row.created_at),
      updatedAt: isoString(row.updated_at),
    };
  }

  private validationError(message: string): BadRequestException {
    return new BadRequestException({ code: 'VALIDATION_ERROR', message });
  }

  private postNotFound(): NotFoundException {
    return new NotFoundException({
      code: 'POST_NOT_FOUND',
      message: 'Post not found',
    });
  }

  private userNotFound(): NotFoundException {
    return new NotFoundException({
      code: 'USER_NOT_FOUND',
      message: 'User not found',
    });
  }

  private forbidden(): ForbiddenException {
    return new ForbiddenException({
      code: 'POST_FORBIDDEN',
      message: 'You cannot manage this post',
    });
  }
}
