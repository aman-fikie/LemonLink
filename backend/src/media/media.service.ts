import {
  BadRequestException,
  Injectable,
  Logger,
  PayloadTooLargeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';

export const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
export const MAX_POST_MEDIA_BYTES = 5 * 1024 * 1024;
export const MAX_STORY_MEDIA_BYTES = 5 * 1024 * 1024;

type ImageExtension = 'jpg' | 'png' | 'webp';

/**
 * Detect an image type from its leading bytes instead of trusting the file
 * extension or client-provided MIME type.
 */
export function detectImageType(buffer: Buffer): ImageExtension | null {
  if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return 'jpg';
  }
  const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (
    buffer.length >= pngSignature.length &&
    pngSignature.every((byte, index) => buffer[index] === byte)
  ) {
    return 'png';
  }
  if (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

/**
 * Stores uploaded images on the local/shared media folder (D-20). Files get a
 * random name; the public URL is `/media/avatars/<name>` and is served by
 * Nginx from the shared volume (or by the Nest static middleware when the API
 * runs directly).
 */
@Injectable()
export class MediaService {
  private readonly logger = new Logger(MediaService.name);
  private readonly rootDir: string;

  constructor(configService: ConfigService) {
    this.rootDir = resolve(configService.get<string>('MEDIA_DIR') ?? 'uploads');
  }

  get mediaRoot(): string {
    return this.rootDir;
  }

  async savePostMedia(buffer: Buffer): Promise<string> {
    if (!buffer || buffer.length === 0) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'media file is required',
      });
    }
    if (buffer.length > MAX_POST_MEDIA_BYTES) {
      throw new PayloadTooLargeException({
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Post media must be 5 MB or smaller',
      });
    }
    const extension = detectImageType(buffer);
    if (!extension) {
      throw new BadRequestException({
        code: 'INVALID_MEDIA_TYPE',
        message: 'Only JPEG, PNG, or WebP images are allowed',
      });
    }

    const directory = join(this.rootDir, 'posts');
    await mkdir(directory, { recursive: true });
    const filename = `${randomUUID()}.${extension}`;
    await writeFile(join(directory, filename), buffer);
    return `/media/posts/${filename}`;
  }

  async saveStoryMedia(buffer: Buffer): Promise<string> {
    if (!buffer || buffer.length === 0) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'media file is required',
      });
    }
    if (buffer.length > MAX_STORY_MEDIA_BYTES) {
      throw new PayloadTooLargeException({
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Story media must be 5 MB or smaller',
      });
    }
    const extension = detectImageType(buffer);
    if (!extension) {
      throw new BadRequestException({
        code: 'INVALID_MEDIA_TYPE',
        message: 'Only JPEG, PNG, or WebP images are allowed',
      });
    }

    const directory = join(this.rootDir, 'stories');
    await mkdir(directory, { recursive: true });
    const filename = `${randomUUID()}.${extension}`;
    await writeFile(join(directory, filename), buffer);
    return `/media/stories/${filename}`;
  }

  async saveAvatar(buffer: Buffer): Promise<string> {
    if (!buffer || buffer.length === 0) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'avatar file is required',
      });
    }
    if (buffer.length > MAX_AVATAR_BYTES) {
      throw new PayloadTooLargeException({
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Avatar image must be 2 MB or smaller',
      });
    }
    const extension = detectImageType(buffer);
    if (!extension) {
      throw new BadRequestException({
        code: 'INVALID_MEDIA_TYPE',
        message: 'Only JPEG, PNG, or WebP images are allowed',
      });
    }

    const directory = join(this.rootDir, 'avatars');
    await mkdir(directory, { recursive: true });
    const filename = `${randomUUID()}.${extension}`;
    await writeFile(join(directory, filename), buffer);
    return `/media/avatars/${filename}`;
  }

  /**
   * Delete a previously uploaded avatar. Only managed `/media/avatars/...`
   * paths are touched; anything else is ignored.
   */
  async deleteByUrl(url: string | null | undefined): Promise<void> {
    await this.deleteManagedFile('avatars', url);
  }

  /**
   * Delete a previously uploaded post image. Only managed `/media/posts/...`
   * paths are touched; anything else is ignored.
   */
  async deletePostMedia(url: string | null | undefined): Promise<void> {
    await this.deleteManagedFile('posts', url);
  }

  /**
   * Delete a previously uploaded story image. Returns false only when the
   * file exists but cannot be removed, so cleanup can retry later. Missing
   * files and unmanaged URLs count as success.
   */
  async deleteStoryMedia(url: string | null | undefined): Promise<boolean> {
    return this.deleteManagedFile('stories', url);
  }

  private async deleteManagedFile(
    folder: 'avatars' | 'posts' | 'stories',
    url: string | null | undefined,
  ): Promise<boolean> {
    const prefix = `/media/${folder}/`;
    if (!url || !url.startsWith(prefix)) {
      return true;
    }
    const filename = basename(url);
    if (!/^[a-f0-9-]+\.(jpg|png|webp)$/.test(filename)) {
      return true;
    }
    try {
      await unlink(join(this.rootDir, folder, filename));
      return true;
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        (error as { code?: string }).code === 'ENOENT'
      ) {
        return true;
      }
      this.logger.warn(
        `Could not delete ${folder} file: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return false;
    }
  }
}
