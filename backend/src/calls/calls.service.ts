import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { ConnectionsService } from '../connections/connections.service';
import { MessagingService } from '../messaging/messaging.service';
import type { DbClient } from '../common/database-client';
import { OutboxService } from '../events/outbox.service';
import { DatabaseService } from '../infra/database.service';
import { RedisService } from '../infra/redis.service';
import { RealtimeBus } from '../realtime/realtime.bus';
import { CallsRepository } from './calls.repository';
import type { CallRecord, CallStatus, CallType } from './calls.types';
import { CallDto, CreateCallDto, TurnCredentialsDto } from './dto/calls.dto';

function iso(value: Date | string | null): string | null {
  if (value === null) return null;
  return value instanceof Date
    ? value.toISOString()
    : new Date(value).toISOString();
}

const RING_TIMEOUT_SECONDS = Number(
  process.env.CALL_RING_TIMEOUT_SECONDS ?? 30,
);

@Injectable()
export class CallsService {
  private readonly localActive = new Map<string, string>();
  private readonly ringTimers = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly repository: CallsRepository,
    private readonly connections: ConnectionsService,
    private readonly messaging: MessagingService,
    private readonly database: DatabaseService,
    private readonly outbox: OutboxService,
    private readonly bus: RealtimeBus,
    private readonly redis: RedisService,
  ) {}

  async createCall(callerId: string, dto: CreateCallDto): Promise<CallDto> {
    if (dto.calleeId === callerId) {
      throw new BadRequestException({
        code: 'SELF_CALL_NOT_ALLOWED',
        message: 'You cannot call yourself',
      });
    }

    const result = await this.database.withTransaction(async (client) => {
      const caller = await this.repository.findActiveUser(client, callerId);
      if (!caller) {
        throw new NotFoundException({
          code: 'USER_NOT_FOUND',
          message: 'User not found',
        });
      }
      const callee = await this.repository.findActiveUser(client, dto.calleeId);
      if (!callee) {
        throw new NotFoundException({
          code: 'USER_NOT_FOUND',
          message: 'User not found',
        });
      }
      if (
        !(await this.connections.findInTransaction(
          client,
          callerId,
          dto.calleeId,
        ))
      ) {
        throw this.connectionRequired();
      }
      if (await this.repository.isBlocked(client, callerId, dto.calleeId)) {
        throw this.blocked();
      }

      // Serialize call creation per participant so two concurrent requests
      // cannot both pass the active-call check.
      await this.repository.lockCallParticipants(
        client,
        callerId,
        dto.calleeId,
      );
      const callerActive = await this.repository.findActiveCallForUser(
        client,
        callerId,
      );
      if (callerActive) {
        throw this.alreadyInCall();
      }
      const calleeActive = await this.repository.findActiveCallForUser(
        client,
        dto.calleeId,
      );
      if (calleeActive) {
        throw this.busy();
      }

      const call = await this.repository.insertCall(client, {
        callerId,
        calleeId: dto.calleeId,
        type: dto.type,
      });

      await this.outbox.record(client, {
        eventType: 'call.initiated',
        key: call.id,
        producer: 'calls',
        payload: {
          callId: call.id,
          callerId,
          calleeId: dto.calleeId,
          type: dto.type,
        },
      });

      return { call, caller };
    });

    await this.setActiveCall(callerId, result.call.id);
    await this.setActiveCall(dto.calleeId, result.call.id);

    this.armRingTimeout(result.call.id, callerId, dto.calleeId);

    this.bus.publish({
      type: 'call.incoming',
      callId: result.call.id,
      callerId,
      calleeId: dto.calleeId,
      callType: dto.type,
      callerUsername: result.caller.username,
      callerDisplayName: result.caller.display_name,
      callerAvatarUrl: result.caller.avatar_url,
    });

    return this.toDto(result.call);
  }

  async acceptCall(userId: string, callId: string): Promise<CallDto> {
    const call = await this.database.withTransaction(async (client) => {
      const locked = await this.repository.lockCall(client, callId);
      if (!locked) {
        throw this.callNotFound();
      }
      if (locked.callee_id !== userId) {
        throw this.callForbidden();
      }
      if (locked.status !== 'ringing') {
        throw this.invalidTransition(locked.status);
      }
      if (
        !(await this.connections.findInTransaction(
          client,
          locked.caller_id,
          locked.callee_id,
        ))
      ) {
        throw this.connectionRequired();
      }
      if (
        await this.repository.isBlocked(
          client,
          locked.caller_id,
          locked.callee_id,
        )
      ) {
        throw this.blocked();
      }
      const updated = await this.repository.updateCall(client, callId, {
        status: 'accepted',
        answeredAt: new Date(),
      });
      if (!updated) {
        throw this.callNotFound();
      }
      await this.outbox.record(client, {
        eventType: 'call.answered',
        key: callId,
        producer: 'calls',
        payload: {
          callId,
          callerId: locked.caller_id,
          calleeId: locked.callee_id,
        },
      });
      return updated;
    });

    this.clearRingTimer(callId);
    this.bus.publish({
      type: 'call.accepted',
      callId,
      callerId: call.caller_id,
      calleeId: call.callee_id,
    });
    return this.toDto(call);
  }

  async declineCall(userId: string, callId: string): Promise<CallDto> {
    const call = await this.endAs(userId, callId, 'declined', 'declined');
    this.bus.publish({
      type: 'call.declined',
      callId,
      callerId: call.caller_id,
      calleeId: call.callee_id,
      declinedBy: userId,
    });
    this.bus.publish({
      type: 'call.ended',
      callId,
      callerId: call.caller_id,
      calleeId: call.callee_id,
      endedBy: userId,
      reason: 'declined',
    });
    return this.toDto(call);
  }

  async cancelCall(userId: string, callId: string): Promise<CallDto> {
    const call = await this.endAs(userId, callId, 'cancelled', 'cancelled');
    this.bus.publish({
      type: 'call.ended',
      callId,
      callerId: call.caller_id,
      calleeId: call.callee_id,
      endedBy: userId,
      reason: 'cancelled',
    });
    return this.toDto(call);
  }

  async endCall(
    userId: string,
    callId: string,
    reason?: 'ended' | 'failed',
  ): Promise<CallDto> {
    const status = reason === 'failed' ? 'failed' : 'ended';
    const call = await this.endAs(userId, callId, status, reason ?? 'ended');
    this.bus.publish({
      type: reason === 'failed' ? 'call.failed' : 'call.ended',
      callId,
      callerId: call.caller_id,
      calleeId: call.callee_id,
      endedBy: userId,
      reason: reason ?? 'ended',
    });
    return this.toDto(call);
  }

  async getCall(userId: string, callId: string): Promise<CallDto> {
    const call = await this.database.withTransaction(async (client) => {
      const locked = await this.repository.findCallById(client, callId);
      if (!locked) {
        throw this.callNotFound();
      }
      if (locked.caller_id !== userId && locked.callee_id !== userId) {
        throw this.callForbidden();
      }
      return locked;
    });
    return this.toDto(call);
  }

  getTurnCredentials(userId: string): TurnCredentialsDto {
    const stunHost = (process.env.STUN_HOST ?? '').trim();
    const stunPort = (process.env.STUN_PORT ?? '3478').trim() || '3478';
    const turnHost = (process.env.TURN_HOST ?? '').trim();
    const turnPort = (process.env.TURN_PORT ?? '3478').trim() || '3478';
    const secret = (process.env.TURN_SECRET ?? '').trim();
    const configuredTtl = Number(
      process.env.TURN_CREDENTIAL_TTL_SECONDS ?? 3600,
    );
    const ttlSeconds =
      Number.isFinite(configuredTtl) && configuredTtl >= 300
        ? Math.min(Math.floor(configuredTtl), 86400)
        : 3600;
    const expiry = Math.floor(Date.now() / 1000) + ttlSeconds;
    const username = `${expiry}:${userId}`;
    const credential = secret
      ? createHmac('sha1', secret).update(username).digest('base64')
      : undefined;

    const iceServers: TurnCredentialsDto['iceServers'] = [];
    if (stunHost) {
      iceServers.push({ urls: `stun:${stunHost}:${stunPort}` });
    } else {
      // Public STUN fallback so calls work without a local STUN host.
      iceServers.push(
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
      );
    }
    if (secret && turnHost && credential) {
      const host =
        turnHost.includes(':') && !turnHost.startsWith('[')
          ? `[${turnHost}]`
          : turnHost;
      iceServers.push({
        urls: [
          `turn:${host}:${turnPort}?transport=udp`,
          `turn:${host}:${turnPort}?transport=tcp`,
        ],
        username,
        credential,
      });
    }
    return { iceServers };
  }

  /**
   * Validate that a signaling event may be relayed for this call: the caller
   * is a participant, the call is still ringing or accepted, and no block
   * exists between the two users.
   */
  async assertSignalingAllowed(
    userId: string,
    callId: string,
  ): Promise<CallDto> {
    const call = await this.getCall(userId, callId);
    if (call.status !== 'ringing' && call.status !== 'accepted') {
      throw new ForbiddenException({
        code: 'CALL_NOT_ACTIVE',
        message: 'Call is not active',
      });
    }
    const otherId = call.callerId === userId ? call.calleeId : call.callerId;
    if (
      await this.repository.isBlocked(this.database.getPool(), userId, otherId)
    ) {
      throw this.blocked();
    }
    return call;
  }

  /**
   * Full blocking: end active ringing/accepted calls between two users inside
   * the block transaction. The caller finalizes timers and realtime state
   * after the transaction commits with [finalizeEndedCalls].
   */
  async endActiveCallsBetweenInTransaction(
    client: DbClient,
    actorId: string,
    a: string,
    b: string,
  ): Promise<CallRecord[]> {
    const calls = await this.repository.findActiveCallsBetween(client, a, b);
    const ended: CallRecord[] = [];
    for (const call of calls) {
      const updated = await this.repository.updateCall(client, call.id, {
        status: 'ended',
        endedAt: new Date(),
        endedBy: actorId,
      });
      if (!updated) {
        continue;
      }
      await this.outbox.record(client, {
        eventType: 'call.ended',
        key: call.id,
        producer: 'calls',
        payload: {
          callId: call.id,
          callerId: updated.caller_id,
          calleeId: updated.callee_id,
          reason: 'blocked',
        },
      });
      ended.push(updated);
    }
    return ended;
  }

  /** Clear timers/active state and notify participants after a block commit. */
  async finalizeEndedCalls(calls: CallRecord[]): Promise<void> {
    for (const call of calls) {
      this.clearRingTimer(call.id);
      await this.clearActiveCall(call.caller_id, call.id);
      await this.clearActiveCall(call.callee_id, call.id);
      this.bus.publish({
        type: 'call.ended',
        callId: call.id,
        callerId: call.caller_id,
        calleeId: call.callee_id,
        reason: 'blocked',
      });
    }
  }

  private async endAs(
    userId: string,
    callId: string,
    status: CallStatus,
    reason: string,
  ): Promise<CallRecord> {
    let historyRow: any = null;
    let historyCreated = false;
    let historyConversationId: string | null = null;
    const call = await this.database.withTransaction(async (client) => {
      const locked = await this.repository.lockCall(client, callId);
      if (!locked) {
        throw this.callNotFound();
      }
      if (locked.caller_id !== userId && locked.callee_id !== userId) {
        throw this.callForbidden();
      }
      if (
        locked.status === 'ended' ||
        locked.status === 'missed' ||
        locked.status === 'cancelled' ||
        locked.status === 'declined' ||
        locked.status === 'failed'
      ) {
        return locked;
      }
      const endedAt = new Date();
      const updated = await this.repository.updateCall(client, callId, {
        status,
        endedAt,
        endedBy: userId,
      });
      if (!updated) {
        throw this.callNotFound();
      }

      if (status === 'ended' || status === 'failed') {
        await this.outbox.record(client, {
          eventType: 'call.ended',
          key: callId,
          producer: 'calls',
          payload: {
            callId,
            callerId: locked.caller_id,
            calleeId: locked.callee_id,
            reason,
          },
        });
      }
      if (status === 'missed') {
        await this.outbox.record(client, {
          eventType: 'call.missed',
          key: callId,
          producer: 'calls',
          payload: {
            callId,
            callerId: locked.caller_id,
            calleeId: locked.callee_id,
          },
        });
      }

      // Persist one call-history item in the private conversation.
      const conversation =
        await this.messaging.ensureDirectConversationInTransaction(
          client,
          locked.caller_id,
          locked.callee_id,
        );
      historyConversationId = conversation.id;
      const finalStatus = this.mapCallHistoryStatus(status);
      const answeredAt = locked.answered_at
        ? new Date(locked.answered_at)
        : null;
      const durationSeconds =
        answeredAt && finalStatus === 'completed'
          ? Math.max(
              0,
              Math.round(
                (endedAt.getTime() - answeredAt.getTime()) / 1000,
              ),
            )
          : answeredAt
            ? Math.max(
                0,
                Math.round(
                  (endedAt.getTime() - answeredAt.getTime()) / 1000,
                ),
              )
            : null;
      const result = await this.messaging.createSystemMessageInTransaction(
        client,
        {
          conversationId: conversation.id,
          senderId: locked.caller_id,
          body: this.callHistoryBody(
            locked.type,
            finalStatus,
            durationSeconds,
          ),
          metadata: {
            kind: 'call',
            callId: locked.id,
            callType: locked.type,
            status: finalStatus,
            startedAt: new Date(locked.started_at).toISOString(),
            answeredAt: answeredAt ? answeredAt.toISOString() : null,
            endedAt: endedAt.toISOString(),
            durationSeconds,
          },
          clientEventId: `call:${locked.id}`,
        },
      );
      historyRow = result.row;
      historyCreated = result.created;

      return updated;
    });

    this.clearRingTimer(callId);
    await this.clearActiveCall(call.caller_id, call.id);
    await this.clearActiveCall(call.callee_id, call.id);

    if (
      historyCreated &&
      historyRow &&
      historyConversationId
    ) {
      const dto = this.messaging.toMessageDto(
        historyRow as Parameters<typeof this.messaging.toMessageDto>[0],
      );
      this.bus.publish({
        type: 'message.created',
        conversationId: historyConversationId,
        message: dto,
        senderId: call.caller_id,
        recipientId: call.callee_id,
      });
    }

    return call;
  }

  private armRingTimeout(
    callId: string,
    callerId: string,
    calleeId: string,
  ): void {
    const timer = setTimeout(() => {
      void this.missCall(callId, callerId, calleeId);
    }, RING_TIMEOUT_SECONDS * 1000);
    timer.unref?.();
    this.ringTimers.set(callId, timer);
  }

  private async missCall(
    callId: string,
    callerId: string,
    calleeId: string,
  ): Promise<void> {
    try {
      let historyRow: any = null;
      let historyCreated = false;
      let historyConversationId: string | null = null;
      const call = await this.database.withTransaction(async (client) => {
        const locked = await this.repository.lockCall(client, callId);
        if (!locked || locked.status !== 'ringing') {
          return null;
        }
        const endedAt = new Date();
        const updated = await this.repository.updateCall(client, callId, {
          status: 'missed',
          endedAt,
        });
        if (!updated) return null;
        await this.outbox.record(client, {
          eventType: 'call.missed',
          key: callId,
          producer: 'calls',
          payload: { callId, callerId, calleeId },
        });

        const conversation =
          await this.messaging.ensureDirectConversationInTransaction(
            client,
            locked.caller_id,
            locked.callee_id,
          );
        historyConversationId = conversation.id;
        const result = await this.messaging.createSystemMessageInTransaction(
          client,
          {
            conversationId: conversation.id,
            senderId: locked.caller_id,
            body: this.callHistoryBody(locked.type, 'missed', null),
            metadata: {
              kind: 'call',
              callId: locked.id,
              callType: locked.type,
              status: 'missed',
              startedAt: new Date(locked.started_at).toISOString(),
              answeredAt: null,
              endedAt: endedAt.toISOString(),
              durationSeconds: null,
            },
            clientEventId: `call:${locked.id}`,
          },
        );
        historyRow = result.row;
        historyCreated = result.created;

        return updated;
      });
      if (!call) return;
      this.ringTimers.delete(callId);
      await this.clearActiveCall(callerId, callId);
      await this.clearActiveCall(calleeId, callId);
      this.bus.publish({
        type: 'call.missed',
        callId,
        callerId,
        calleeId,
      });
      this.bus.publish({
        type: 'call.ended',
        callId,
        callerId,
        calleeId,
        reason: 'missed',
      });

      if (historyCreated && historyRow && historyConversationId) {
        const dto = this.messaging.toMessageDto(historyRow);
        this.bus.publish({
          type: 'message.created',
          conversationId: historyConversationId,
          message: dto,
          senderId: callerId,
          recipientId: calleeId,
        });
      }
    } catch {
      // Ignore; the call may already be handled.
    }
  }

  private async setActiveCall(userId: string, callId: string): Promise<void> {
    this.localActive.set(userId, callId);
    try {
      const redisClient = this.redis?.client as {
        set?: (...args: unknown[]) => Promise<unknown>;
      };
      if (redisClient?.set) {
        await redisClient.set(`call:active:${userId}`, callId, 'EX', 3600);
      }
    } catch {
      // ignore
    }
  }

  private async clearActiveCall(
    userId: string,
    callId?: string,
  ): Promise<void> {
    const current = this.localActive.get(userId);
    if (callId && current && current !== callId) {
      // check redis too
    }
    this.localActive.delete(userId);
    try {
      const redisClient = this.redis?.client as {
        get?: (key: string) => Promise<string | null>;
        del?: (key: string) => Promise<unknown>;
      };
      if (redisClient?.get && redisClient?.del) {
        const value = await redisClient.get(`call:active:${userId}`);
        if (!callId || value === callId) {
          await redisClient.del(`call:active:${userId}`);
        } else if (value) {
          this.localActive.set(userId, value);
        }
      }
    } catch {
      // ignore
    }
  }

  private clearRingTimer(callId: string): void {
    const timer = this.ringTimers.get(callId);
    if (timer) {
      clearTimeout(timer);
      this.ringTimers.delete(callId);
    }
  }

  private mapCallHistoryStatus(status: CallStatus): string {
    switch (status) {
      case 'ended':
        return 'completed';
      case 'declined':
        return 'rejected';
      case 'missed':
        return 'missed';
      case 'failed':
        return 'failed';
      case 'cancelled':
        return 'cancelled';
      default:
        return status;
    }
  }

  private callHistoryBody(
    type: CallType,
    status: string,
    durationSeconds: number | null,
  ): string {
    const label = type === 'video' ? 'Video call' : 'Audio call';
    const statusLabel = status.charAt(0).toUpperCase() + status.slice(1);
    if (durationSeconds !== null && status === 'completed') {
      const minutes = Math.floor(durationSeconds / 60)
        .toString()
        .padStart(2, '0');
      const seconds = (durationSeconds % 60).toString().padStart(2, '0');
      return `${label} • ${statusLabel} • ${minutes}:${seconds}`;
    }
    return `${label} • ${statusLabel}`;
  }

  private toDto(call: CallRecord): CallDto {
    return {
      id: call.id,
      callerId: call.caller_id,
      calleeId: call.callee_id,
      type: call.type,
      status: call.status,
      startedAt: iso(call.started_at) ?? new Date().toISOString(),
      answeredAt: iso(call.answered_at),
      endedAt: iso(call.ended_at),
      endedBy: call.ended_by,
    };
  }

  private connectionRequired(): ForbiddenException {
    return new ForbiddenException({
      code: 'CONNECTION_REQUIRED',
      message: 'Calls are only allowed between connected users',
    });
  }

  private blocked(): ForbiddenException {
    return new ForbiddenException({
      code: 'CALL_BLOCKED',
      message: 'Calls are not allowed between blocked users',
    });
  }

  private busy(): ForbiddenException {
    return new ForbiddenException({
      code: 'CALL_BUSY',
      message: 'The callee is already in a call',
    });
  }

  private alreadyInCall(): ForbiddenException {
    return new ForbiddenException({
      code: 'CALL_ALREADY_ACTIVE',
      message: 'You are already in a call',
    });
  }

  private callNotFound(): NotFoundException {
    return new NotFoundException({
      code: 'CALL_NOT_FOUND',
      message: 'Call not found',
    });
  }

  private callForbidden(): ForbiddenException {
    return new ForbiddenException({
      code: 'CALL_FORBIDDEN',
      message: 'You are not a participant of this call',
    });
  }

  private invalidTransition(status: string): BadRequestException {
    return new BadRequestException({
      code: 'CALL_INVALID_STATE',
      message: `Call is not ringing (current: ${status})`,
    });
  }
}
