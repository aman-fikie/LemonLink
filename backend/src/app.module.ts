import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from './auth/auth.module';
import { validateEnv } from './config/env.validation';
import { CallsModule } from './calls/calls.module';
import { CommunitiesModule } from './communities/communities.module';
import { ConnectionsModule } from './connections/connections.module';
import { EventsModule } from './events/events.module';
import { GroupsModule } from './groups/groups.module';
import { HealthModule } from './health/health.module';
import { InfraModule } from './infra/infra.module';
import { LemonExchangeModule } from './lemon-exchange/lemon-exchange.module';
import { MessagingModule } from './messaging/messaging.module';
import { NotificationsModule } from './notifications/notifications.module';
import { PostsModule } from './posts/posts.module';
import { StoriesModule } from './stories/stories.module';
import { ProfilesModule } from './profiles/profiles.module';
import { DiscoveryModule } from './discovery/discovery.module';
import { PresenceModule } from './realtime/presence.module';
import { RealtimeBusModule } from './realtime/realtime-bus.module';
import { RealtimeModule } from './realtime/realtime.module';
import { ModerationModule } from './moderation/moderation.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      validate: validateEnv,
    }),
    InfraModule,
    HealthModule,
    AuthModule,
    ProfilesModule,
    DiscoveryModule,
    EventsModule,
    CallsModule,
    ConnectionsModule,
    LemonExchangeModule,
    PresenceModule,
    RealtimeBusModule,
    MessagingModule,
    NotificationsModule,
    GroupsModule,
    CommunitiesModule,
    PostsModule,
    StoriesModule,
    RealtimeModule,
    ModerationModule,
  ],
})
export class AppModule {}
