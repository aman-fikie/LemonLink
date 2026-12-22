import 'package:material_ui/material_ui.dart';

/// Lifecycle status of a Lemon Exchange (FR-17 to FR-19).
enum ExchangeStatus {
  pending,
  accepted,
  declined,
  cancelled;

  static ExchangeStatus fromJson(String? value) {
    return switch (value) {
      'accepted' => ExchangeStatus.accepted,
      'declined' => ExchangeStatus.declined,
      'cancelled' => ExchangeStatus.cancelled,
      _ => ExchangeStatus.pending,
    };
  }
}

/// Direction of an exchange relative to the signed-in user.
enum ExchangeDirection {
  incoming,
  outgoing;

  static ExchangeDirection fromJson(String? value) {
    return value == 'outgoing'
        ? ExchangeDirection.outgoing
        : ExchangeDirection.incoming;
  }
}

@immutable
class ExchangeUser {
  const ExchangeUser({
    required this.id,
    required this.username,
    required this.displayName,
    this.avatarUrl,
  });

  final String id;
  final String username;
  final String displayName;
  final String? avatarUrl;

  factory ExchangeUser.fromJson(Map<String, dynamic> json) {
    return ExchangeUser(
      id: json['id'] as String,
      username: (json['username'] as String?) ?? '',
      displayName: (json['displayName'] as String?) ?? '',
      avatarUrl: json['avatarUrl'] as String?,
    );
  }
}

@immutable
class LemonExchange {
  const LemonExchange({
    required this.id,
    required this.status,
    required this.direction,
    required this.sender,
    required this.recipient,
    required this.createdAt,
    this.message,
    this.respondedAt,
    this.conversationId,
  });

  final String id;
  final ExchangeStatus status;
  final ExchangeDirection direction;
  final ExchangeUser sender;
  final ExchangeUser recipient;
  final String createdAt;
  final String? message;
  final String? respondedAt;

  /// Direct conversation id returned by the accept endpoint.
  final String? conversationId;

  /// The other participant from the signed-in user's point of view.
  ExchangeUser get counterpart =>
      direction == ExchangeDirection.outgoing ? recipient : sender;

  bool get isPending => status == ExchangeStatus.pending;

  factory LemonExchange.fromJson(Map<String, dynamic> json) {
    return LemonExchange(
      id: json['id'] as String,
      status: ExchangeStatus.fromJson(json['status'] as String?),
      direction: ExchangeDirection.fromJson(json['direction'] as String?),
      sender: ExchangeUser.fromJson(json['sender'] as Map<String, dynamic>),
      recipient: ExchangeUser.fromJson(
        json['recipient'] as Map<String, dynamic>,
      ),
      createdAt: (json['createdAt'] as String?) ?? '',
      message: json['message'] as String?,
      respondedAt: json['respondedAt'] as String?,
      conversationId: json['conversationId'] as String?,
    );
  }
}

@immutable
class ExchangePage {
  const ExchangePage({required this.items, this.nextCursor});

  final List<LemonExchange> items;
  final String? nextCursor;

  factory ExchangePage.fromJson(Map<String, dynamic> json) {
    final rawItems = json['items'];
    return ExchangePage(
      items: rawItems is List
          ? rawItems
              .whereType<Map<String, dynamic>>()
              .map(LemonExchange.fromJson)
              .toList()
          : const [],
      nextCursor: json['nextCursor'] as String?,
    );
  }
}

@immutable
class ConnectionUser {
  const ConnectionUser({
    required this.id,
    required this.username,
    required this.displayName,
    this.bio,
    this.avatarUrl,
  });

  final String id;
  final String username;
  final String displayName;
  final String? bio;
  final String? avatarUrl;

  factory ConnectionUser.fromJson(Map<String, dynamic> json) {
    return ConnectionUser(
      id: json['id'] as String,
      username: (json['username'] as String?) ?? '',
      displayName: (json['displayName'] as String?) ?? '',
      bio: json['bio'] as String?,
      avatarUrl: json['avatarUrl'] as String?,
    );
  }
}

@immutable
class UserConnection {
  const UserConnection({
    required this.id,
    required this.connectedAt,
    required this.user,
  });

  final String id;
  final String connectedAt;
  final ConnectionUser user;

  factory UserConnection.fromJson(Map<String, dynamic> json) {
    return UserConnection(
      id: json['id'] as String,
      connectedAt: (json['connectedAt'] as String?) ?? '',
      user: ConnectionUser.fromJson(json['user'] as Map<String, dynamic>),
    );
  }
}

@immutable
class ConnectionPage {
  const ConnectionPage({required this.items, this.nextCursor});

  final List<UserConnection> items;
  final String? nextCursor;

  factory ConnectionPage.fromJson(Map<String, dynamic> json) {
    final rawItems = json['items'];
    return ConnectionPage(
      items: rawItems is List
          ? rawItems
              .whereType<Map<String, dynamic>>()
              .map(UserConnection.fromJson)
              .toList()
          : const [],
      nextCursor: json['nextCursor'] as String?,
    );
  }
}
