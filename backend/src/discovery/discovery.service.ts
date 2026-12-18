import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DiscoveryRepository } from './discovery.repository';
import { DiscoveryProfileDto, MyQrCodeDto } from './dto/discovery.dto';
import { DiscoverySearchQueryDto } from './dto/discovery.dto';

@Injectable()
export class DiscoveryService {
  constructor(private readonly repository: DiscoveryRepository) {}

  async search(
    currentUserId: string,
    query: DiscoverySearchQueryDto,
  ): Promise<DiscoveryProfileDto[]> {
    const q = query.q?.trim();
    const username = query.username?.trim();
    const displayName = query.displayName?.trim();
    if (!q && !username && !displayName) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'A search query is required',
      });
    }

    const rows = await this.repository.search(
      currentUserId,
      { q, username, displayName },
      query.limit ?? 20,
    );

    return rows.map((row) => ({
      id: row.user_id,
      username: row.username,
      displayName: row.display_name,
      bio: row.bio,
      avatarUrl: row.avatar_url,
      coverUrl: row.cover_url,
    }));
  }

  async getMyQrCode(currentUserId: string): Promise<MyQrCodeDto> {
    const username = await this.repository.findUsername(currentUserId);
    if (!username) {
      throw new NotFoundException({
        code: 'PROFILE_NOT_FOUND',
        message: 'Profile not found',
      });
    }
    return {
      payload: `lemonlink://profile/${username}`,
      username,
      profileUrl: `/profiles/${username}`,
    };
  }
}
