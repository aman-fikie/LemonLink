import { Injectable } from '@nestjs/common';
import { Observable, Subject } from 'rxjs';
import type { GroupMemberDto } from '../groups/dto/groups.dto';
import type { MessageDto } from '../messaging/dto/messaging.dto';
import type { NotificationDto } from '../notifications/dto/notifications.dto';

/**
 * In-process event bus between the REST Messaging/Groups services and the
 * Socket.IO gateway. It carries events after the database transaction commits;
 * clients on other backend instances receive them through the Redis Socket.IO
 * adapter.
 */
export type RealtimeBusEvent =
  | {
      type: 'message.created';
      conversationId: string;
      message: MessageDto;
      senderId: string;
      recipientId: string | null;
      /** Active member ids for group conversations (includes the sender). */
      memberIds?: string[];
      /** Members blocked with the sender; they do not get the live message. */
      excludeUserIds?: string[];
    }
  | {
      type: 'message.deleted';
      conversationId: string;
      messageId: string;
      senderId: string;
      recipientId: string | null;
      /** Active member ids for group conversations. */
      memberIds?: string[];
    }
  | {
      type: 'messages.read';
      conversationId: string;
      readerId: string;
      otherUserId: string;
      messageIds: string[];
      readAt: string;
    }
  | {
      type: 'messages.delivered';
      conversationId: string;
      readerId: string;
      otherUserId: string;
      messageIds: string[];
      deliveredAt: string;
    }
  | {
      type: 'conversation.updated';
      conversationId: string;
      userIds: string[];
    }
  | {
      type: 'group.created';
      conversationId: string;
      memberIds: string[];
    }
  | {
      type: 'group.member_added';
      conversationId: string;
      member: GroupMemberDto;
      memberIds: string[];
    }
  | {
      type: 'group.member_removed';
      conversationId: string;
      userId: string;
      memberIds: string[];
    }
  | {
      type: 'call.incoming';
      callId: string;
      callerId: string;
      calleeId: string;
      callType: 'audio' | 'video';
      callerUsername: string;
      callerDisplayName: string;
      callerAvatarUrl: string | null;
    }
  | {
      type: 'call.accepted';
      callId: string;
      callerId: string;
      calleeId: string;
    }
  | {
      type: 'call.declined';
      callId: string;
      callerId: string;
      calleeId: string;
      declinedBy: string;
    }
  | {
      type: 'call.ended';
      callId: string;
      callerId: string;
      calleeId: string;
      endedBy?: string;
      reason?: string;
    }
  | {
      type: 'call.missed';
      callId: string;
      callerId: string;
      calleeId: string;
    }
  | {
      type: 'call.failed';
      callId: string;
      callerId: string;
      calleeId: string;
      endedBy?: string;
      reason?: string;
    }
  | {
      type: 'notification.new';
      userId: string;
      notification: NotificationDto;
    }
  | {
      type: 'user.blocked';
      blockerId: string;
      blockedId: string;
    }
  | {
      type: 'user.suspended';
      userId: string;
    };

@Injectable()
export class RealtimeBus {
  private readonly subject = new Subject<RealtimeBusEvent>();

  publish(event: RealtimeBusEvent): void {
    this.subject.next(event);
  }

  stream(): Observable<RealtimeBusEvent> {
    return this.subject.asObservable();
  }
}
