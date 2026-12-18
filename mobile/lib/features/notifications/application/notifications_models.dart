class NotificationActor {
  const NotificationActor({
    required this.id,
    required this.username,
    required this.displayName,
    this.avatarUrl,
  });

  final String id;
  final String username;
  final String displayName;
  final String? avatarUrl;

  factory NotificationActor.fromJson(Map<String, dynamic> json) {
    return NotificationActor(
      id: (json['id'] ?? '') as String,
      username: (json['username'] ?? '') as String,
      displayName: (json['displayName'] ?? json['username'] ?? '') as String,
      avatarUrl: json['avatarUrl'] as String?,
    );
  }
}

class AppNotification {
  const AppNotification({
    required this.id,
    required this.type,
    required this.payload,
    required this.createdAt,
    this.actor,
    this.entityType,
    this.entityId,
    this.title,
    this.body,
    this.readAt,
  });

  final String id;
  final String type;
  final NotificationActor? actor;
  final String? entityType;
  final String? entityId;
  final Map<String, dynamic> payload;
  final String? title;
  final String? body;
  final String? readAt;
  final String createdAt;

  bool get isRead => readAt != null;

  String? get conversationType => payload['conversationType'] is String
      ? payload['conversationType'] as String
      : null;

  String? get authorId =>
      payload['authorId'] is String ? payload['authorId'] as String : null;

  AppNotification copyWith({String? readAt, bool clearReadAt = false}) {
    return AppNotification(
      id: id,
      type: type,
      actor: actor,
      entityType: entityType,
      entityId: entityId,
      payload: payload,
      title: title,
      body: body,
      readAt: clearReadAt ? null : (readAt ?? this.readAt),
      createdAt: createdAt,
    );
  }

  factory AppNotification.fromJson(Map<String, dynamic> json) {
    final rawActor = json['actor'];
    final rawPayload = json['payload'];
    return AppNotification(
      id: (json['id'] ?? '') as String,
      type: (json['type'] ?? '') as String,
      actor: rawActor is Map<String, dynamic>
          ? NotificationActor.fromJson(rawActor)
          : rawActor is Map
              ? NotificationActor.fromJson(Map<String, dynamic>.from(rawActor))
              : null,
      entityType: json['entityType'] as String?,
      entityId: json['entityId'] as String?,
      payload: rawPayload is Map<String, dynamic>
          ? rawPayload
          : rawPayload is Map
              ? Map<String, dynamic>.from(rawPayload)
              : const <String, dynamic>{},
      title: json['title'] as String?,
      body: json['body'] as String?,
      readAt: json['readAt'] as String?,
      createdAt: (json['createdAt'] ?? '') as String,
    );
  }
}

class NotificationPage {
  const NotificationPage({
    required this.items,
    required this.unreadCount,
    this.nextCursor,
  });

  final List<AppNotification> items;
  final String? nextCursor;
  final int unreadCount;

  factory NotificationPage.fromJson(Map<String, dynamic> json) {
    final rawItems = (json['items'] ?? const <dynamic>[]) as List<dynamic>;
    return NotificationPage(
      items: rawItems
          .whereType<Map>()
          .map((item) =>
              AppNotification.fromJson(Map<String, dynamic>.from(item)))
          .toList(),
      nextCursor: json['nextCursor'] as String?,
      unreadCount: (json['unreadCount'] as num?)?.toInt() ?? 0,
    );
  }
}

class PushDevice {
  const PushDevice({
    required this.id,
    required this.provider,
    required this.endpoint,
    required this.createdAt,
    required this.lastSeenAt,
  });

  final String id;
  final String provider;
  final String endpoint;
  final String createdAt;
  final String lastSeenAt;

  factory PushDevice.fromJson(Map<String, dynamic> json) {
    return PushDevice(
      id: (json['id'] ?? '') as String,
      provider: (json['provider'] ?? '') as String,
      endpoint: (json['endpoint'] ?? '') as String,
      createdAt: (json['createdAt'] ?? '') as String,
      lastSeenAt: (json['lastSeenAt'] ?? '') as String,
    );
  }
}
