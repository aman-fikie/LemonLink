import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class AuthUserDto {
  @ApiProperty({ example: '3f6c0c2e-2d7b-4e0e-8a0f-6f0a4c1e9a4e' })
  id!: string;

  @ApiProperty({ example: 'abebe_addis' })
  username!: string;

  @ApiProperty({
    example: 'abebe@example.com',
    nullable: true,
    description: 'Only returned to the authenticated owner.',
  })
  email!: string | null;

  @ApiProperty({
    example: '+251911234567',
    nullable: true,
    description: 'Only returned to the authenticated owner.',
  })
  phone!: string | null;

  @ApiProperty({ example: 'Abebe Bikila' })
  displayName!: string;

  @ApiProperty({
    example: 'Sharing culture, one lemon at a time.',
    nullable: true,
  })
  bio!: string | null;

  @ApiProperty({ enum: ['en', 'am'] })
  locale!: 'en' | 'am';

  @ApiProperty({ enum: ['user', 'moderator'] })
  role!: 'user' | 'moderator';

  @ApiProperty({ enum: ['active', 'suspended', 'deleted'] })
  status!: 'active' | 'suspended' | 'deleted';

  @ApiProperty({
    enum: ['13-17', '18+'],
    description:
      'Age band used for age-appropriate defaults. The exact date of birth is never returned.',
  })
  ageBand!: '13-17' | '18+';

  @ApiProperty({ example: '2026-12-16T12:00:00.000Z' })
  createdAt!: string;
}

export class AuthTokensDto {
  @ApiProperty({
    description: 'Short-lived access JWT (HS256). Send as Bearer token.',
  })
  accessToken!: string;

  @ApiProperty({
    description:
      'Opaque refresh token. Store in secure storage and send only to /auth/refresh.',
  })
  refreshToken!: string;

  @ApiProperty({ example: 'Bearer' })
  tokenType!: 'Bearer';

  @ApiProperty({
    example: 900,
    description: 'Access token lifetime in seconds.',
  })
  expiresIn!: number;
}

export class AuthResponseDto {
  @ApiProperty({ type: AuthUserDto })
  user!: AuthUserDto;

  @ApiProperty({ type: AuthTokensDto })
  tokens!: AuthTokensDto;
}

export class LogoutResponseDto {
  @ApiProperty({ example: true })
  success!: boolean;

  @ApiPropertyOptional({
    example: 2,
    description: 'Number of sessions revoked by logout-all.',
  })
  revokedSessions?: number;
}
