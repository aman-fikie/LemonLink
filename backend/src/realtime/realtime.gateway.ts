import { HttpException, Logger, UnauthorizedException } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { Subscription } from 'rxjs';
import type { Server, Socket } from 'socket.io';
import { AuthService } from '../auth/auth.service';
import { RateLimitService } from '../common/rate-limit.service';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CallsService } from '../calls/calls.service';
import { ConnectionsService } from '../connections/connections.service';
import { MessagingService } from '../messaging/messaging.service';
import { PresenceService } from './presence.service';
import { RealtimeBus, RealtimeBusEvent } from './realtime.bus';

interface SocketData {
  user?: AuthenticatedUser;
  expiresAt?: Date | null;
  heartbeat?: NodeJS.Timeout;
  expiryTimer?: NodeJS.Timeout;
}

type AuthedSocket = Socket & { data: SocketData };

interface SocketAckResponse {
  ok: boolean;
  data?: unknown;
  error?: { code: string; message: string };
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const HEARTBEAT_INTERVAL_MS = 30_000;

function parseCorsOrigins(): boolean | string[] {
  const raw = process.env.CORS_ORIGINS ?? '*';
  if (raw.trim() === '*') {
    return true;
  }
  return raw
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

/**
 * Socket.IO gateway for private messaging (FR-23 to FR-30).
 *
 * - JWT in handshake `auth.token`, checked against the active session in
 *   PostgreSQL (same check as REST). Invalid sockets are rejected at handshake.
 * - Each socket joins `user:<id>` and the rooms of its active conversations.
 * - Cross-instance delivery uses the Redis adapter configured in main.ts.
 * - All send/read/delete writes still go through MessagingService so REST and
 *   Socket.IO enforce the same connection, block, and membership rules.
 */
@WebSocketGateway({ cors: { origin: parseCorsOrigins() } })
export class RealtimeGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  private readonly logger = new Logger(RealtimeGateway.name);
  private busSubscription?: Subscription;

  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly authService: AuthService,
    private readonly messaging: MessagingService,
    private readonly connections: ConnectionsService,
    private readonly calls: CallsService,
    private readonly presence: PresenceService,
    private readonly bus: RealtimeBus,
    private readonly rateLimit: RateLimitService,
  ) {}

  afterInit(server: Server): void {
    this.server = server;

    server.use(async (socket: AuthedSocket, next) => {
      try {
        const auth = socket.handshake.auth as { token?: unknown } | undefined;
        const token = typeof auth?.token === 'string' ? auth.token.trim() : '';
        if (!token) {
          next(new Error('UNAUTHORIZED'));
          return;
        }
        const result = await this.authService.authenticateSocketToken(token);
        const address = socket.handshake.address ?? 'unknown';
        await this.rateLimit.enforce(
          `rl:socket:${result.user.id}:${address}`,
          20,
          60,
        );
        socket.data.user = result.user;
        socket.data.expiresAt = result.expiresAt;
        next();
      } catch (error) {
        next(new Error(this.errorCode(error)));
      }
    });

    this.busSubscription = this.bus
      .stream()
      .subscribe((event) => this.handleBusEvent(event));
  }

  async handleConnection(socket: AuthedSocket): Promise<void> {
    const user = socket.data.user;
    if (!user) {
      socket.disconnect(true);
      return;
    }
    const userId = user.id;

    try {
      await socket.join(`user:${userId}`);
      const conversationIds =
        await this.messaging.getActiveConversationIds(userId);
      await Promise.all(
        conversationIds.map((id) => socket.join(`conversation:${id}`)),
      );
      // Messages queued while this user was offline are delivered now.
      await this.messaging.markIncomingDeliveredOnConnect(userId);
    } catch (error) {
      this.logger.warn(
        `Socket room join failed for ${userId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }

    await this.presence.markOnline(userId);
    await this.broadcastPresence(userId, 'online', null);

    socket.data.heartbeat = setInterval(() => {
      void this.presence.refresh(userId);
    }, HEARTBEAT_INTERVAL_MS);
    socket.data.heartbeat.unref?.();

    const expiresAt = socket.data.expiresAt;
    if (expiresAt) {
      const ttl = expiresAt.getTime() - Date.now();
      if (ttl <= 0) {
        socket.emit('auth:expired');
        socket.disconnect(true);
        return;
      }
      socket.data.expiryTimer = setTimeout(() => {
        socket.emit('auth:expired');
        socket.disconnect(true);
      }, ttl);
      socket.data.expiryTimer.unref?.();
    }
  }

  async handleDisconnect(socket: AuthedSocket): Promise<void> {
    if (socket.data.heartbeat) {
      clearInterval(socket.data.heartbeat);
      socket.data.heartbeat = undefined;
    }
    if (socket.data.expiryTimer) {
      clearTimeout(socket.data.expiryTimer);
      socket.data.expiryTimer = undefined;
    }

    const user = socket.data.user;
    if (!user) {
      return;
    }
    try {
      const remaining = await this.server.in(`user:${user.id}`).fetchSockets();
      if (remaining.length === 0) {
        const lastSeen = await this.presence.markOffline(user.id);
        await this.broadcastPresence(user.id, 'offline', lastSeen);
      }
    } catch (error) {
      this.logger.warn(
        `Socket disconnect cleanup failed for ${user.id}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  @SubscribeMessage('message:send')
  async onMessageSend(
    @ConnectedSocket() socket: AuthedSocket,
    @MessageBody() payload: unknown,
  ): Promise<SocketAckResponse> {
    try {
      const user = this.requireUser(socket);
      const input = this.parseSendPayload(payload);
      const message = await this.messaging.sendMessage(user.id, input.id, {
        body: input.body,
        clientEventId: input.clientEventId ?? undefined,
      });
      return { ok: true, data: message };
    } catch (error) {
      return this.errorResponse(error);
    }
  }

  @SubscribeMessage('conversation:read')
  async onConversationRead(
    @ConnectedSocket() socket: AuthedSocket,
    @MessageBody() payload: unknown,
  ): Promise<SocketAckResponse> {
    try {
      const user = this.requireUser(socket);
      const data = this.asRecord(payload);
      const conversationId = this.requireUuid(data.conversationId);
      let lastReadMessageId: string | undefined;
      if (
        data.lastReadMessageId !== undefined &&
        data.lastReadMessageId !== null
      ) {
        lastReadMessageId = this.requireUuid(data.lastReadMessageId);
      }
      const receipt = await this.messaging.markRead(user.id, conversationId, {
        lastReadMessageId,
      });
      return { ok: true, data: receipt };
    } catch (error) {
      return this.errorResponse(error);
    }
  }

  @SubscribeMessage('conversation:join')
  async onConversationJoin(
    @ConnectedSocket() socket: AuthedSocket,
    @MessageBody() payload: unknown,
  ): Promise<SocketAckResponse> {
    try {
      const user = this.requireUser(socket);
      const data = this.asRecord(payload);
      const conversationId = this.requireUuid(data.conversationId);
      const info = await this.messaging.getRealtimeJoinInfo(
        user.id,
        conversationId,
      );
      await socket.join(`conversation:${info.conversationId}`);
      return { ok: true, data: { conversationId: info.conversationId } };
    } catch (error) {
      return this.errorResponse(error);
    }
  }

  @SubscribeMessage('call:accept')
  async onCallAccept(
    @ConnectedSocket() socket: AuthedSocket,
    @MessageBody() payload: unknown,
  ): Promise<SocketAckResponse> {
    try {
      const user = this.requireUser(socket);
      const data = this.asRecord(payload);
      const callId = this.requireUuid(data.callId);
      await this.calls.acceptCall(user.id, callId);
      return { ok: true, data: { callId } };
    } catch (error) {
      return this.errorResponse(error);
    }
  }

  @SubscribeMessage('call:decline')
  async onCallDecline(
    @ConnectedSocket() socket: AuthedSocket,
    @MessageBody() payload: unknown,
  ): Promise<SocketAckResponse> {
    try {
      const user = this.requireUser(socket);
      const data = this.asRecord(payload);
      const callId = this.requireUuid(data.callId);
      await this.calls.declineCall(user.id, callId);
      return { ok: true, data: { callId } };
    } catch (error) {
      return this.errorResponse(error);
    }
  }

  @SubscribeMessage('call:cancel')
  async onCallCancel(
    @ConnectedSocket() socket: AuthedSocket,
    @MessageBody() payload: unknown,
  ): Promise<SocketAckResponse> {
    try {
      const user = this.requireUser(socket);
      const data = this.asRecord(payload);
      const callId = this.requireUuid(data.callId);
      await this.calls.cancelCall(user.id, callId);
      return { ok: true, data: { callId } };
    } catch (error) {
      return this.errorResponse(error);
    }
  }

  @SubscribeMessage('call:end')
  async onCallEnd(
    @ConnectedSocket() socket: AuthedSocket,
    @MessageBody() payload: unknown,
  ): Promise<SocketAckResponse> {
    try {
      const user = this.requireUser(socket);
      const data = this.asRecord(payload);
      const callId = this.requireUuid(data.callId);
      const reason = data.reason === 'failed' ? 'failed' : 'ended';
      await this.calls.endCall(user.id, callId, reason);
      return { ok: true, data: { callId } };
    } catch (error) {
      return this.errorResponse(error);
    }
  }

  @SubscribeMessage('call:offer')
  async onCallOffer(
    @ConnectedSocket() socket: AuthedSocket,
    @MessageBody() payload: unknown,
  ): Promise<SocketAckResponse> {
    try {
      const user = this.requireUser(socket);
      const data = this.asRecord(payload);
      const callId = this.requireUuid(data.callId);
      const sdp = data.sdp;
      if (typeof sdp !== 'string' || sdp.trim().length === 0) {
        throw new HttpException(
          { code: 'VALIDATION_ERROR', message: 'sdp is required' },
          400,
        );
      }
      const call = await this.calls.assertSignalingAllowed(user.id, callId);
      if (call.callerId !== user.id) {
        throw new HttpException(
          {
            code: 'CALL_FORBIDDEN',
            message: 'Only the caller can send an offer',
          },
          403,
        );
      }
      const otherId = call.calleeId;
      this.server.to(`user:${otherId}`).emit('call:offer', {
        callId,
        sdp,
        from: user.id,
      });
      return { ok: true, data: { callId } };
    } catch (error) {
      return this.errorResponse(error);
    }
  }

  @SubscribeMessage('call:answer')
  async onCallAnswer(
    @ConnectedSocket() socket: AuthedSocket,
    @MessageBody() payload: unknown,
  ): Promise<SocketAckResponse> {
    try {
      const user = this.requireUser(socket);
      const data = this.asRecord(payload);
      const callId = this.requireUuid(data.callId);
      const sdp = data.sdp;
      if (typeof sdp !== 'string' || sdp.trim().length === 0) {
        throw new HttpException(
          { code: 'VALIDATION_ERROR', message: 'sdp is required' },
          400,
        );
      }
      const call = await this.calls.assertSignalingAllowed(user.id, callId);
      if (call.calleeId !== user.id) {
        throw new HttpException(
          {
            code: 'CALL_FORBIDDEN',
            message: 'Only the callee can send an answer',
          },
          403,
        );
      }
      const otherId = call.callerId;
      this.server.to(`user:${otherId}`).emit('call:answer', {
        callId,
        sdp,
        from: user.id,
      });
      return { ok: true, data: { callId } };
    } catch (error) {
      return this.errorResponse(error);
    }
  }

  @SubscribeMessage('call:ice-candidate')
  async onCallIceCandidate(
    @ConnectedSocket() socket: AuthedSocket,
    @MessageBody() payload: unknown,
  ): Promise<SocketAckResponse> {
    try {
      const user = this.requireUser(socket);
      const data = this.asRecord(payload);
      const callId = this.requireUuid(data.callId);
      const candidate = data.candidate;
      if (candidate === undefined || candidate === null) {
        throw new HttpException(
          { code: 'VALIDATION_ERROR', message: 'candidate is required' },
          400,
        );
      }
      const call = await this.calls.assertSignalingAllowed(user.id, callId);
      const otherId = call.callerId === user.id ? call.calleeId : call.callerId;
      this.server.to(`user:${otherId}`).emit('call:ice-candidate', {
        callId,
        candidate,
      });
      return { ok: true, data: { callId } };
    } catch (error) {
      return this.errorResponse(error);
    }
  }

  /** Emit one bus event to the affected rooms (works across instances). */
  private handleBusEvent(event: RealtimeBusEvent): void {
    switch (event.type) {
      case 'notification.new': {
        this.server
          .to(`user:${event.userId}`)
          .emit('notification:new', { notification: event.notification });
        break;
      }
      case 'message.created': {
        const room = `conversation:${event.conversationId}`;
        if (event.memberIds) {
          // Group conversation: join every active member's sockets to the
          // room, and also emit to each authorized member's user room. The
          // direct user-room emit does not depend on room-join timing across
          // backend instances, so the sender and every online member receive
          // the message. Members blocked with the sender are skipped.
          const excluded = new Set(event.excludeUserIds ?? []);
          for (const memberId of event.memberIds) {
            this.server.in(`user:${memberId}`).socketsJoin(room);
            if (excluded.has(memberId)) {
              continue;
            }
            this.server.to(`user:${memberId}`).emit('message:new', {
              conversationId: event.conversationId,
              message: event.message,
            });
          }
          for (const memberId of event.memberIds) {
            this.server.to(`user:${memberId}`).emit('conversation:updated', {
              conversationId: event.conversationId,
            });
          }
          break;
        }
        this.server.in(`user:${event.senderId}`).socketsJoin(room);
        if (event.recipientId) {
          this.server.in(`user:${event.recipientId}`).socketsJoin(room);
        }
        this.server.to(room).emit('message:new', {
          conversationId: event.conversationId,
          message: event.message,
        });
        this.server.to(`user:${event.senderId}`).emit('conversation:updated', {
          conversationId: event.conversationId,
        });
        if (event.recipientId) {
          this.server
            .to(`user:${event.recipientId}`)
            .emit('conversation:updated', {
              conversationId: event.conversationId,
            });
        }
        break;
      }
      case 'message.deleted': {
        if (event.memberIds) {
          for (const memberId of event.memberIds) {
            this.server.to(`user:${memberId}`).emit('message:deleted', {
              conversationId: event.conversationId,
              messageId: event.messageId,
            });
            this.server.to(`user:${memberId}`).emit('conversation:updated', {
              conversationId: event.conversationId,
            });
          }
          break;
        }
        this.server
          .to(`conversation:${event.conversationId}`)
          .emit('message:deleted', {
            conversationId: event.conversationId,
            messageId: event.messageId,
          });
        this.server.to(`user:${event.senderId}`).emit('conversation:updated', {
          conversationId: event.conversationId,
        });
        if (event.recipientId) {
          this.server
            .to(`user:${event.recipientId}`)
            .emit('conversation:updated', {
              conversationId: event.conversationId,
            });
        }
        break;
      }
      case 'messages.read': {
        this.server
          .to(`conversation:${event.conversationId}`)
          .emit('message:read', {
            conversationId: event.conversationId,
            readerId: event.readerId,
            messageIds: event.messageIds,
            readAt: event.readAt,
          });
        this.server.to(`user:${event.readerId}`).emit('conversation:updated', {
          conversationId: event.conversationId,
        });
        this.server
          .to(`user:${event.otherUserId}`)
          .emit('conversation:updated', {
            conversationId: event.conversationId,
          });
        break;
      }
      case 'messages.delivered': {
        this.server
          .to(`conversation:${event.conversationId}`)
          .emit('message:delivered', {
            conversationId: event.conversationId,
            messageIds: event.messageIds,
            deliveredAt: event.deliveredAt,
          });
        break;
      }
      case 'conversation.updated': {
        for (const userId of event.userIds) {
          this.server.to(`user:${userId}`).emit('conversation:updated', {
            conversationId: event.conversationId,
          });
        }
        break;
      }
      case 'group.created': {
        const room = `conversation:${event.conversationId}`;
        for (const memberId of event.memberIds) {
          this.server.in(`user:${memberId}`).socketsJoin(room);
          this.server.to(`user:${memberId}`).emit('conversation:updated', {
            conversationId: event.conversationId,
          });
        }
        break;
      }
      case 'group.member_added': {
        const room = `conversation:${event.conversationId}`;
        this.server.in(`user:${event.member.id}`).socketsJoin(room);
        for (const memberId of event.memberIds) {
          this.server.to(`user:${memberId}`).emit('group:member_added', {
            conversationId: event.conversationId,
            member: event.member,
          });
          this.server.to(`user:${memberId}`).emit('conversation:updated', {
            conversationId: event.conversationId,
          });
        }
        break;
      }
      case 'group.member_removed': {
        const room = `conversation:${event.conversationId}`;
        this.server.in(`user:${event.userId}`).socketsLeave(room);
        for (const memberId of event.memberIds) {
          this.server.to(`user:${memberId}`).emit('group:member_removed', {
            conversationId: event.conversationId,
            userId: event.userId,
          });
          this.server.to(`user:${memberId}`).emit('conversation:updated', {
            conversationId: event.conversationId,
          });
        }
        this.server.to(`user:${event.userId}`).emit('group:member_removed', {
          conversationId: event.conversationId,
          userId: event.userId,
        });
        this.server.to(`user:${event.userId}`).emit('conversation:updated', {
          conversationId: event.conversationId,
        });
        break;
      }
      case 'call.incoming': {
        this.server.to(`user:${event.calleeId}`).emit('call:incoming', {
          callId: event.callId,
          callerId: event.callerId,
          callerUsername: event.callerUsername,
          callerDisplayName: event.callerDisplayName,
          callerAvatarUrl: event.callerAvatarUrl,
          type: event.callType,
        });
        break;
      }
      case 'call.accepted': {
        this.server.to(`user:${event.callerId}`).emit('call:accepted', {
          callId: event.callId,
        });
        break;
      }
      case 'call.declined': {
        this.server.to(`user:${event.callerId}`).emit('call:declined', {
          callId: event.callId,
        });
        break;
      }
      case 'call.ended': {
        for (const userId of [event.callerId, event.calleeId]) {
          this.server.to(`user:${userId}`).emit('call:ended', {
            callId: event.callId,
            reason: event.reason ?? 'ended',
          });
        }
        break;
      }
      case 'call.missed': {
        for (const userId of [event.callerId, event.calleeId]) {
          this.server.to(`user:${userId}`).emit('call:missed', {
            callId: event.callId,
          });
          this.server.to(`user:${userId}`).emit('call:ended', {
            callId: event.callId,
            reason: 'missed',
          });
        }
        break;
      }
      case 'call.failed': {
        for (const userId of [event.callerId, event.calleeId]) {
          this.server.to(`user:${userId}`).emit('call:failed', {
            callId: event.callId,
            reason: event.reason ?? 'failed',
          });
          this.server.to(`user:${userId}`).emit('call:ended', {
            callId: event.callId,
            reason: event.reason ?? 'failed',
          });
        }
        break;
      }
      case 'user.blocked': {
        this.server
          .to(`user:${event.blockerId}`)
          .emit('block:updated', { userId: event.blockedId, blocked: true });
        break;
      }
      case 'user.suspended': {
        void this.disconnectUser(event.userId);
        break;
      }
    }
  }

  /** Suspended accounts lose every live socket on every backend instance. */
  private async disconnectUser(userId: string): Promise<void> {
    try {
      const room = this.server.in(`user:${userId}`);
      const sockets = await room.fetchSockets();
      for (const socket of sockets) {
        for (const joined of socket.rooms) {
          if (joined !== socket.id) {
            socket.leave(joined);
          }
        }
        socket.emit('auth:suspended');
        socket.disconnect(true);
      }
    } catch (error) {
      this.logger.warn(
        `Socket disconnect failed for ${userId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  private async broadcastPresence(
    userId: string,
    status: 'online' | 'offline',
    lastSeen: string | null,
  ): Promise<void> {
    try {
      const connectionIds = await this.connections.listConnectedUserIds(userId);
      for (const id of connectionIds) {
        this.server.to(`user:${id}`).emit('presence:update', {
          userId,
          status,
          lastSeen,
        });
      }
    } catch (error) {
      this.logger.warn(
        `Presence broadcast failed for ${userId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  private requireUser(socket: AuthedSocket): AuthenticatedUser {
    if (!socket.data.user) {
      throw new UnauthorizedException({
        code: 'UNAUTHORIZED',
        message: 'Authentication required',
      });
    }
    return socket.data.user;
  }

  private asRecord(payload: unknown): Record<string, unknown> {
    if (
      typeof payload !== 'object' ||
      payload === null ||
      Array.isArray(payload)
    ) {
      throw new HttpException(
        { code: 'VALIDATION_ERROR', message: 'Invalid event payload' },
        400,
      );
    }
    return payload as Record<string, unknown>;
  }

  private requireUuid(value: unknown): string {
    if (typeof value !== 'string' || !UUID_PATTERN.test(value)) {
      throw new HttpException(
        { code: 'VALIDATION_ERROR', message: 'A valid id is required' },
        400,
      );
    }
    return value;
  }

  private parseSendPayload(payload: unknown): {
    id: string;
    body: string;
    clientEventId?: string | null;
  } {
    const data = this.asRecord(payload);
    const id = this.requireUuid(data.conversationId);
    if (typeof data.body !== 'string') {
      throw new HttpException(
        { code: 'VALIDATION_ERROR', message: 'body must be a string' },
        400,
      );
    }
    const body = data.body.trim();
    if (body.length === 0 || body.length > 4000) {
      throw new HttpException(
        {
          code: 'VALIDATION_ERROR',
          message: 'body must be 1 to 4000 characters',
        },
        400,
      );
    }
    let clientEventId: string | null = null;
    if (data.clientEventId !== undefined && data.clientEventId !== null) {
      if (
        typeof data.clientEventId !== 'string' ||
        data.clientEventId.trim().length === 0 ||
        data.clientEventId.trim().length > 128
      ) {
        throw new HttpException(
          {
            code: 'VALIDATION_ERROR',
            message: 'clientEventId must be 1 to 128 characters',
          },
          400,
        );
      }
      clientEventId = data.clientEventId.trim();
    }
    return { id, body, clientEventId };
  }

  private errorCode(error: unknown): string {
    if (error instanceof HttpException) {
      const payload = error.getResponse();
      if (
        typeof payload === 'object' &&
        payload !== null &&
        typeof (payload as Record<string, unknown>).code === 'string'
      ) {
        return (payload as Record<string, unknown>).code as string;
      }
      return error.getStatus() === 401 ? 'UNAUTHORIZED' : 'ERROR';
    }
    return 'UNAUTHORIZED';
  }

  private errorResponse(error: unknown): SocketAckResponse {
    if (error instanceof HttpException) {
      const payload = error.getResponse();
      let code = 'ERROR';
      let message = error.message;
      if (typeof payload === 'object' && payload !== null) {
        const record = payload as Record<string, unknown>;
        if (typeof record.code === 'string') {
          code = record.code;
        }
        const bodyMessage = record.message;
        if (Array.isArray(bodyMessage)) {
          message = bodyMessage.map((item) => String(item)).join('; ');
        } else if (typeof bodyMessage === 'string') {
          message = bodyMessage;
        }
      }
      return { ok: false, error: { code, message } };
    }
    this.logger.error(
      `Socket handler failed: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return {
      ok: false,
      error: { code: 'INTERNAL_ERROR', message: 'Internal server error' },
    };
  }
}
