import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { RateLimitService } from '../common/rate-limit.service';
import { MediaService } from '../media/media.service';
import type {
  CreateProfileDto,
  OwnProfileDto,
  PublicProfileDto,
  UpdateProfileDto,
} from './dto/profile.dto';
import type { ProfileRecord, PublicProfileRecord } from './profile.types';
import {
  ProfileExistsError,
  ProfilesRepository,
  ProfileUserMissingError,
} from './profiles.repository';

function isoString(value: Date | string): string {
  return value instanceof Date
    ? value.toISOString()
    : new Date(value).toISOString();
}

@Injectable()
export class ProfilesService {
  constructor(
    private readonly repository: ProfilesRepository,
    private readonly media: MediaService,
    private readonly rateLimit: RateLimitService,
  ) {}

  /**
   * FR-06: create the current user's profile. Registration already inserts a
   * profile row, so this endpoint is for completing a missing profile and
   * returns 409 PROFILE_EXISTS when one already exists.
   */
  async createMyProfile(
    userId: string,
    dto: CreateProfileDto,
  ): Promise<OwnProfileDto> {
    try {
      const profile = await this.repository.createProfile({
        userId,
        displayName: dto.displayName,
        bio: this.normalizeBio(dto.bio),
        locale: dto.locale ?? 'en',
      });
      return this.toOwnDto(profile);
    } catch (error) {
      if (error instanceof ProfileExistsError) {
        throw new ConflictException({
          code: 'PROFILE_EXISTS',
          message: 'Profile already exists',
        });
      }
      if (error instanceof ProfileUserMissingError) {
        throw this.profileNotFound();
      }
      throw error;
    }
  }

  async getMyProfile(userId: string): Promise<OwnProfileDto> {
    const profile = await this.repository.findOwnProfile(userId);
    if (!profile) {
      throw this.profileNotFound();
    }
    return this.toOwnDto(profile);
  }

  /** FR-07: update only the authenticated user's own profile. */
  async updateMyProfile(
    userId: string,
    dto: UpdateProfileDto,
  ): Promise<OwnProfileDto> {
    const bio = dto.bio === undefined ? undefined : this.normalizeBio(dto.bio);

    const updated = await this.repository.updateProfile(userId, {
      displayName: dto.displayName,
      bio,
      locale: dto.locale,
    });
    if (!updated) {
      throw this.profileNotFound();
    }
    return this.toOwnDto(updated);
  }

  /** Replace the current user's avatar with an uploaded image. */
  async uploadAvatar(
    userId: string,
    file: { buffer: Buffer } | undefined,
  ): Promise<OwnProfileDto> {
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'avatar file is required',
      });
    }
    await this.rateLimit.enforce(`rl:media:${userId}`, 30, 3600);

    const existing = await this.repository.findOwnProfile(userId);
    if (!existing) {
      throw this.profileNotFound();
    }

    const newUrl = await this.media.saveAvatar(file.buffer);
    let updated: ProfileRecord | null;
    try {
      updated = await this.repository.updateAvatar(userId, newUrl);
    } catch (error) {
      await this.media.deleteByUrl(newUrl);
      throw error;
    }
    if (!updated) {
      await this.media.deleteByUrl(newUrl);
      throw this.profileNotFound();
    }

    if (existing.avatar_url && existing.avatar_url !== newUrl) {
      await this.media.deleteByUrl(existing.avatar_url);
    }
    return this.toOwnDto(updated);
  }

  /**
   * FR-08, FR-09, FR-11: public/basic profile for registered users. Returns
   * 404 for unknown, suspended, deleted, and blocked profiles alike, so the
   * response does not reveal that a profile exists behind a block.
   */
  async getPublicProfile(
    viewerId: string,
    username: string,
  ): Promise<PublicProfileDto> {
    const normalized = username.trim().toLowerCase();
    const profile = await this.repository.findPublicProfile(
      viewerId,
      normalized,
    );
    if (!profile) {
      throw this.profileNotFound();
    }
    return this.toPublicDto(profile);
  }

  private normalizeBio(value: string | undefined): string | null {
    if (value === undefined) {
      return null;
    }
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
  }

  private profileNotFound(): NotFoundException {
    return new NotFoundException({
      code: 'PROFILE_NOT_FOUND',
      message: 'Profile not found',
    });
  }

  private toPublicDto(profile: PublicProfileRecord): PublicProfileDto {
    const connected = profile.is_connected === true;
    return {
      id: profile.user_id,
      username: profile.username,
      displayName: profile.display_name,
      bio: profile.bio,
      avatarUrl: profile.avatar_url,
      coverUrl: profile.cover_url,
      isConnected: connected,
      // Blocked profiles never reach this mapping (they return 404), so an
      // accepted connection is the remaining requirement for messaging.
      canMessage: connected,
    };
  }

  private toOwnDto(profile: ProfileRecord): OwnProfileDto {
    return {
      ...this.toPublicDto(profile),
      locale: profile.locale,
      createdAt: isoString(profile.created_at),
      updatedAt: isoString(profile.updated_at),
    };
  }
}
