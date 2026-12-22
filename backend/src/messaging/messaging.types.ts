export type ConversationType = 'direct' | 'group';

export type MessageType = 'text' | 'image' | 'system';

export type GroupRole = 'owner' | 'admin' | 'member';

export interface ConversationRecord {
  id: string;
  type: ConversationType;
  title: string | null;
  avatar_url: string | null;
  created_by: string;
  direct_key: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface ConversationMemberRecord {
  conversation_id: string;
  user_id: string;
  role: string;
  joined_at: Date | string;
  left_at: Date | string | null;
  last_read_at: Date | string | null;
}

export interface MessageRecord {
  id: string;
  conversation_id: string;
  sender_id: string;
  type: MessageType;
  body: string | null;
  media_url: string | null;
  reply_to_id: string | null;
  client_event_id: string | null;
  created_at: Date | string;
  edited_at: Date | string | null;
  deleted_at: Date | string | null;
  delivered_at: Date | string | null;
  read_at: Date | string | null;
  metadata: Record<string, unknown> | null;
}

/** Conversation row joined with the other member's public card and summary. */
export interface ConversationListRecord extends ConversationRecord {
  other_user_id: string;
  other_username: string;
  other_display_name: string;
  other_avatar_url: string | null;
  last_message_id: string | null;
  last_message_body: string | null;
  last_message_sender_id: string | null;
  last_message_created_at: Date | string | null;
  last_message_deleted_at: Date | string | null;
  unread_count: number;
}

export interface MessageWithSenderRecord extends MessageRecord {
  sender_username: string;
  sender_display_name: string;
  sender_avatar_url: string | null;
}

export interface ActiveUserRecord {
  id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
  date_of_birth?: string | null;
}

/** Active member row joined with the member's public card. */
export interface GroupMemberRecord extends ConversationMemberRecord {
  role: GroupRole;
  username: string;
  display_name: string;
  avatar_url: string | null;
}

/** Group conversation row with the viewer's role and summary fields. */
export interface GroupSummaryRecord extends ConversationRecord {
  my_role: GroupRole;
  member_count: number;
  last_message_id: string | null;
  last_message_body: string | null;
  last_message_sender_id: string | null;
  last_message_created_at: Date | string | null;
  last_message_deleted_at: Date | string | null;
  unread_count: number;
}
