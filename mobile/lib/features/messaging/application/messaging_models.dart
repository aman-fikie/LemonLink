import 'package:material_ui/material_ui.dart';

/// Delivery indicator state of a message (FR-26).
enum MessageDeliveryStatus {
  sending,
  sent,
  delivered,
  read,
  failed;

  static MessageDeliveryStatus fromJson(String? value) {
    return switch (value) {
      'read' => MessageDeliveryStatus.read,
      'delivered' => MessageDeliveryStatus.delivered,
      _ => MessageDeliveryStatus.sent,
    };
  }

  String get json => name;
}

@immutable
class MessagingUser {
  const MessagingUser({
    required this.id,
    required this.username,
    required this.displayName,
    this.avatarUrl,
    this.online = false,
    this.lastSeen,
  });

  final String id;
  final String username;
  final String displayName;
  final String? avatarUrl;
  final bool online;
  final String? lastSeen;

  MessagingUser copyWith({bool? online, String? lastSeen}) {
    return MessagingUser(
      id: id,
      username: username,
      displayName: displayName,
      avatarUrl: avatarUrl,
      online: online ?? this.online,
      lastSeen: lastSeen ?? this.lastSeen,
    );
  }

  factory MessagingUser.fromJson(Map<String, dynamic> json) {
    return MessagingUser(
      id: json['id'] as String,
      username: (json['username'] as String?) ?? '',
      displayName: (json['displayName'] as String?) ?? '',
      avatarUrl: json['avatarUrl'] as String?,
      online: json['online'] == true,
      lastSeen: json['lastSeen'] as String?,
    );
  }
}

@immutable
class ConversationLastMessage {
  const ConversationLastMessage({
    required this.id,
    required this.senderId,
    required this.createdAt,
    this.body,
    this.deleted = false,
  });

  final String id;
  final String? body;
  final String senderId;
  final String createdAt;
  final bool deleted;

  factory ConversationLastMessage.fromJson(Map<String, dynamic> json) {
    return ConversationLastMessage(
      id: json['id'] as String,
      body: json['body'] as String?,
      senderId: (json['senderId'] as String?) ?? '',
      createdAt: (json['createdAt'] as String?) ?? '',
      deleted: json['deleted'] == true,
    );
  }
}

@immutable
class Conversation {
  const Conversation({
    required this.id,
    required this.otherUser,
    required this.createdAt,
    required this.updatedAt,
    this.lastMessage,
    this.unreadCount = 0,
  });

  final String id;
  final MessagingUser otherUser;
  final ConversationLastMessage? lastMessage;
  final int unreadCount;
  final String createdAt;
  final String updatedAt;

  Conversation copyWith({
    MessagingUser? otherUser,
    ConversationLastMessage? lastMessage,
    int? unreadCount,
    String? updatedAt,
    bool clearLastMessage = false,
  }) {
    return Conversation(
      id: id,
      otherUser: otherUser ?? this.otherUser,
      lastMessage: clearLastMessage ? null : (lastMessage ?? this.lastMessage),
      unreadCount: unreadCount ?? this.unreadCount,
      createdAt: createdAt,
      updatedAt: updatedAt ?? this.updatedAt,
    );
  }

  factory Conversation.fromJson(Map<String, dynamic> json) {
    final rawLast = json['lastMessage'];
    return Conversation(
      id: json['id'] as String,
      otherUser: MessagingUser.fromJson(
        json['otherUser'] as Map<String, dynamic>,
      ),
      lastMessage: rawLast is Map<String, dynamic>
          ? ConversationLastMessage.fromJson(rawLast)
          : null,
      unreadCount: (json['unreadCount'] as num?)?.toInt() ?? 0,
      createdAt: (json['createdAt'] as String?) ?? '',
      updatedAt: (json['updatedAt'] as String?) ?? '',
    );
  }
}

@immutable
class ConversationPage {
  const ConversationPage({required this.items, this.nextCursor});

  final List<Conversation> items;
  final String? nextCursor;

  factory ConversationPage.fromJson(Map<String, dynamic> json) {
    final rawItems = json['items'];
    return ConversationPage(
      items: rawItems is List
          ? rawItems
              .whereType<Map<String, dynamic>>()
              .map(Conversation.fromJson)
              .toList()
          : const [],
      nextCursor: json['nextCursor'] as String?,
    );
  }
}

@immutable
class MessageSender {
  const MessageSender({
    required this.id,
    required this.username,
    required this.displayName,
    this.avatarUrl,
  });

  final String id;
  final String username;
  final String displayName;
  final String? avatarUrl;

  factory MessageSender.fromJson(Map<String, dynamic> json) {
    return MessageSender(
      id: json['id'] as String,
      username: (json['username'] as String?) ?? '',
      displayName: (json['displayName'] as String?) ?? '',
      avatarUrl: json['avatarUrl'] as String?,
    );
  }
}

@immutable
class ChatMessage {
  const ChatMessage({
    required this.id,
    required this.conversationId,
    required this.sender,
    required this.createdAt,
    this.type = 'text',
    this.body,
    this.mediaUrl,
    this.deleted = false,
    this.deletedAt,
    this.deliveredAt,
    this.readAt,
    this.status = MessageDeliveryStatus.sent,
    this.clientEventId,
    this.metadata,
  });

  final String id;
  final String conversationId;
  final MessageSender sender;
  final String type;
  final String? body;
  final String? mediaUrl;
  final bool deleted;
  final String? deletedAt;
  final String createdAt;
  final String? deliveredAt;
  final String? readAt;
  final MessageDeliveryStatus status;
  final String? clientEventId;
  final Map<String, dynamic>? metadata;

  bool isMine(String userId) => sender.id == userId;

  /// True for an optimistic message that has not been acknowledged yet.
  bool get isLocal => id.startsWith('local:');

  ChatMessage withStatus(MessageDeliveryStatus next) {
    if (status == next) {
      return this;
    }
    return ChatMessage(
      id: id,
      conversationId: conversationId,
      sender: sender,
      type: type,
      body: body,
      mediaUrl: mediaUrl,
      deleted: deleted,
      deletedAt: deletedAt,
      createdAt: createdAt,
      deliveredAt: deliveredAt,
      readAt: readAt,
      status: next,
      clientEventId: clientEventId,
      metadata: metadata,
    );
  }

  ChatMessage markDelivered(String at) {
    if (deleted || status != MessageDeliveryStatus.sent) {
      return this;
    }
    return ChatMessage(
      id: id,
      conversationId: conversationId,
      sender: sender,
      type: type,
      body: body,
      mediaUrl: mediaUrl,
      deleted: deleted,
      deletedAt: deletedAt,
      createdAt: createdAt,
      deliveredAt: deliveredAt ?? at,
      readAt: readAt,
      status: MessageDeliveryStatus.delivered,
      clientEventId: clientEventId,
      metadata: metadata,
    );
  }

  ChatMessage markRead(String at) {
    if (deleted) {
      return this;
    }
    return ChatMessage(
      id: id,
      conversationId: conversationId,
      sender: sender,
      type: type,
      body: body,
      mediaUrl: mediaUrl,
      deleted: deleted,
      deletedAt: deletedAt,
      createdAt: createdAt,
      deliveredAt: deliveredAt ?? at,
      readAt: readAt ?? at,
      status: MessageDeliveryStatus.read,
      clientEventId: clientEventId,
      metadata: metadata,
    );
  }

  ChatMessage asDeleted({String? at}) {
    if (deleted) {
      return this;
    }
    return ChatMessage(
      id: id,
      conversationId: conversationId,
      sender: sender,
      type: type,
      body: null,
      mediaUrl: null,
      deleted: true,
      deletedAt: at ?? deletedAt,
      createdAt: createdAt,
      deliveredAt: deliveredAt,
      readAt: readAt,
      status: status,
      clientEventId: clientEventId,
      metadata: metadata,
    );
  }

  factory ChatMessage.fromJson(Map<String, dynamic> json) {
    return ChatMessage(
      id: json['id'] as String,
      conversationId: (json['conversationId'] as String?) ?? '',
      sender: MessageSender.fromJson(json['sender'] as Map<String, dynamic>),
      type: (json['type'] as String?) ?? 'text',
      body: json['body'] as String?,
      mediaUrl: json['mediaUrl'] as String?,
      deleted: json['deleted'] == true,
      deletedAt: json['deletedAt'] as String?,
      createdAt: (json['createdAt'] as String?) ?? '',
      deliveredAt: json['deliveredAt'] as String?,
      readAt: json['readAt'] as String?,
      status: MessageDeliveryStatus.fromJson(json['status'] as String?),
      clientEventId: json['clientEventId'] as String?,
      metadata: json['metadata'] is Map<String, dynamic>
          ? Map<String, dynamic>.from(json['metadata'] as Map)
          : (json['metadata'] is Map
              ? Map<String, dynamic>.from(json['metadata'] as Map)
              : null),
    );
  }
}

@immutable
class MessagePage {
  const MessagePage({required this.items, this.nextCursor});

  /// Messages newest first.
  final List<ChatMessage> items;
  final String? nextCursor;

  factory MessagePage.fromJson(Map<String, dynamic> json) {
    final rawItems = json['items'];
    return MessagePage(
      items: rawItems is List
          ? rawItems
              .whereType<Map<String, dynamic>>()
              .map(ChatMessage.fromJson)
              .toList()
          : const [],
      nextCursor: json['nextCursor'] as String?,
    );
  }
}

@immutable
class ReadReceipt {
  const ReadReceipt({
    required this.conversationId,
    required this.readerId,
    required this.readAt,
    required this.messageIds,
  });

  final String conversationId;
  final String readerId;
  final String readAt;
  final List<String> messageIds;

  factory ReadReceipt.fromJson(Map<String, dynamic> json) {
    final rawIds = json['messageIds'];
    return ReadReceipt(
      conversationId: (json['conversationId'] as String?) ?? '',
      readerId: (json['readerId'] as String?) ?? '',
      readAt: (json['readAt'] as String?) ?? '',
      messageIds: rawIds is List
          ? rawIds.whereType<String>().toList()
          : const [],
    );
  }
}
