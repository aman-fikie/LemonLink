import 'dart:async';

import 'package:socket_io_client/socket_io_client.dart' as io;

import '../../../core/config/api_config.dart';
import '../../notifications/application/notifications_models.dart';
import 'group_models.dart';
import 'messaging_models.dart';

/// Events pushed by the Socket.IO gateway (docs/architecture/realtime-messaging.md).
sealed class RealtimeEvent {
  const RealtimeEvent();
}

class RealtimeConnectionChanged extends RealtimeEvent {
  const RealtimeConnectionChanged(this.connected);

  final bool connected;
}

class RealtimeAuthExpired extends RealtimeEvent {
  const RealtimeAuthExpired();
}

class RealtimeMessageNew extends RealtimeEvent {
  const RealtimeMessageNew(
      {required this.conversationId, required this.message});

  final String conversationId;
  final ChatMessage message;
}

class RealtimeMessageDeleted extends RealtimeEvent {
  const RealtimeMessageDeleted({
    required this.conversationId,
    required this.messageId,
  });

  final String conversationId;
  final String messageId;
}

class RealtimeMessageRead extends RealtimeEvent {
  const RealtimeMessageRead({
    required this.conversationId,
    required this.readerId,
    required this.messageIds,
    required this.readAt,
  });

  final String conversationId;
  final String readerId;
  final List<String> messageIds;
  final String readAt;
}

class RealtimeMessageDelivered extends RealtimeEvent {
  const RealtimeMessageDelivered({
    required this.conversationId,
    required this.messageIds,
    required this.deliveredAt,
  });

  final String conversationId;
  final List<String> messageIds;
  final String deliveredAt;
}

class RealtimeConversationUpdated extends RealtimeEvent {
  const RealtimeConversationUpdated(this.conversationId);

  final String conversationId;
}

class RealtimePresenceUpdate extends RealtimeEvent {
  const RealtimePresenceUpdate({
    required this.userId,
    required this.online,
    this.lastSeen,
  });

  final String userId;
  final bool online;
  final String? lastSeen;
}

class RealtimeGroupMemberAdded extends RealtimeEvent {
  const RealtimeGroupMemberAdded({
    required this.conversationId,
    required this.member,
  });

  final String conversationId;
  final GroupMember member;
}

class RealtimeGroupMemberRemoved extends RealtimeEvent {
  const RealtimeGroupMemberRemoved({
    required this.conversationId,
    required this.userId,
  });

  final String conversationId;
  final String userId;
}

class RealtimeNotificationNew extends RealtimeEvent {
  const RealtimeNotificationNew(this.notification);

  final AppNotification notification;
}

class RealtimeCallIncoming extends RealtimeEvent {
  const RealtimeCallIncoming({
    required this.callId,
    required this.callerId,
    required this.type,
    this.callerUsername,
    this.callerDisplayName,
    this.callerAvatarUrl,
  });

  final String callId;
  final String callerId;
  final String type;
  final String? callerUsername;
  final String? callerDisplayName;
  final String? callerAvatarUrl;
}

/// Thrown when a Socket.IO send cannot be acknowledged (disconnected or
/// timeout). The chat controller falls back to REST in that case.
class RealtimeSendException implements Exception {
  const RealtimeSendException([this.message = 'Realtime send unavailable']);

  final String message;

  @override
  String toString() => 'RealtimeSendException($message)';
}

class RealtimeCallAccepted extends RealtimeEvent {
  const RealtimeCallAccepted({required this.callId});

  final String callId;
}

class RealtimeCallDeclined extends RealtimeEvent {
  const RealtimeCallDeclined({required this.callId});

  final String callId;
}

class RealtimeCallEnded extends RealtimeEvent {
  const RealtimeCallEnded({required this.callId, this.reason});

  final String callId;
  final String? reason;
}

class RealtimeCallMissed extends RealtimeEvent {
  const RealtimeCallMissed({required this.callId});

  final String callId;
}

class RealtimeCallFailed extends RealtimeEvent {
  const RealtimeCallFailed({required this.callId, this.reason});

  final String callId;
  final String? reason;
}

class RealtimeCallOffer extends RealtimeEvent {
  const RealtimeCallOffer({required this.callId, required this.sdp});

  final String callId;
  final String sdp;
}

class RealtimeCallAnswer extends RealtimeEvent {
  const RealtimeCallAnswer({required this.callId, required this.sdp});

  final String callId;
  final String sdp;
}

class RealtimeCallIceCandidate extends RealtimeEvent {
  const RealtimeCallIceCandidate({
    required this.callId,
    required this.candidate,
  });

  final String callId;
  final dynamic candidate;
}

/// Client interface for the realtime connection. Tests replace it with a fake.
abstract class MessagingRealtimeClient {
  Stream<RealtimeEvent> get events;

  bool get isConnected;

  Future<void> connect(String accessToken);

  void disconnect();

  void dispose();

  void send(String event, Map<String, dynamic> payload);

  /// Emits [event] and waits for the server acknowledgement envelope.
  /// Throws [RealtimeSendException] when the socket cannot deliver or ack.
  Future<Map<String, dynamic>> sendWithAck(
    String event,
    Map<String, dynamic> payload, {
    Duration timeout = const Duration(seconds: 12),
  });
}

/// Socket.IO implementation. Connects with the access JWT in the handshake
/// `auth.token`, upgrades straight to WebSocket, and reconnects automatically
/// with the same token (a fresh token is used when the screen reconnects after
/// the session is refreshed).
class SocketIoMessagingRealtimeClient implements MessagingRealtimeClient {
  final StreamController<RealtimeEvent> _events =
      StreamController<RealtimeEvent>.broadcast();
  io.Socket? _socket;
  Future<void>? _connecting;
  Completer<void>? _connectCompleter;
  Timer? _connectTimeout;
  // The UI starts in the connected state, so a failed initial handshake must
  // emit `false` to show the reconnecting banner.
  bool _lastNotifiedConnected = true;

  static const _authErrorCodes = <String>{
    'UNAUTHORIZED',
    'TOKEN_EXPIRED',
    'INVALID_TOKEN',
    'SESSION_REVOKED',
  };

  @override
  Stream<RealtimeEvent> get events => _events.stream;

  @override
  bool get isConnected => _socket?.connected ?? false;

  @override
  Future<void> connect(String accessToken) {
    final existing = _socket;
    if (existing != null && existing.connected) {
      return Future<void>.value();
    }
    final pending = _connecting;
    if (pending != null) {
      return pending;
    }

    if (existing != null) {
      existing.dispose();
      _socket = null;
    }

    final completer = Completer<void>();
    _connectCompleter = completer;
    late final Future<void> future;
    future = completer.future.whenComplete(() {
      _connectTimeout?.cancel();
      _connectTimeout = null;
      if (identical(_connecting, future)) {
        _connecting = null;
      }
      if (identical(_connectCompleter, completer)) {
        _connectCompleter = null;
      }
    });
    _connecting = future;

    final socket = io.io(
      ApiConfig.socketUrl,
      io.OptionBuilder()
          .setTransports(['websocket'])
          .setAuth({'token': accessToken})
          .enableReconnection()
          .setReconnectionDelay(1000)
          .setReconnectionDelayMax(5000)
          .disableAutoConnect()
          .build(),
    );
    _socket = socket;

    _connectTimeout = Timer(const Duration(seconds: 12), () {
      if (!completer.isCompleted) {
        completer.completeError(
          const RealtimeSendException('Realtime connection timed out'),
        );
      }
    });

    socket.onConnect((_) {
      if (!completer.isCompleted) {
        completer.complete();
      }
      _notifyConnection(true);
    });
    socket.onDisconnect((_) => _notifyConnection(false));
    socket.onConnectError((error) {
      _notifyConnection(false);
      final message = '$error';
      final isAuthError = _authErrorCodes.any(message.contains);
      if (!completer.isCompleted) {
        completer.completeError(RealtimeSendException(message));
      }
      // The handshake rejected an expired or revoked token. Ask the manager
      // to reconnect with a refreshed access token.
      if (isAuthError) {
        _add(const RealtimeAuthExpired());
      }
    });
    socket.on('auth:expired', (_) => _add(const RealtimeAuthExpired()));
    socket.on('message:new', _onMessageNew);
    socket.on('message:deleted', _onMessageDeleted);
    socket.on('message:read', _onMessageRead);
    socket.on('message:delivered', _onMessageDelivered);
    socket.on('conversation:updated', _onConversationUpdated);
    socket.on('notification:new', _onNotificationNew);
    socket.on('presence:update', _onPresenceUpdate);
    socket.on('group:member_added', _onGroupMemberAdded);
    socket.on('group:member_removed', _onGroupMemberRemoved);
    socket.on('call:incoming', _onCallIncoming);
    socket.on('call:accepted', _onCallAccepted);
    socket.on('call:declined', _onCallDeclined);
    socket.on('call:ended', _onCallEnded);
    socket.on('call:missed', _onCallMissed);
    socket.on('call:failed', _onCallFailed);
    socket.on('call:offer', _onCallOffer);
    socket.on('call:answer', _onCallAnswer);
    socket.on('call:ice-candidate', _onCallIceCandidate);

    socket.connect();
    return future;
  }

  @override
  void disconnect() {
    _connectTimeout?.cancel();
    _connectTimeout = null;
    final completer = _connectCompleter;
    if (completer != null && !completer.isCompleted) {
      completer.completeError(
        const RealtimeSendException('Realtime connection closed'),
      );
    }
    _connectCompleter = null;
    _connecting = null;
    final socket = _socket;
    _socket = null;
    if (socket != null) {
      socket.dispose();
    }
    _notifyConnection(false);
  }

  @override
  void send(String event, Map<String, dynamic> payload) {
    _socket?.emit(event, payload);
  }

  @override
  Future<Map<String, dynamic>> sendWithAck(
    String event,
    Map<String, dynamic> payload, {
    Duration timeout = const Duration(seconds: 12),
  }) {
    final socket = _socket;
    if (socket == null || !socket.connected) {
      return Future.error(const RealtimeSendException());
    }
    final completer = Completer<Map<String, dynamic>>();
    final timer = Timer(timeout, () {
      if (!completer.isCompleted) {
        completer.completeError(
          const RealtimeSendException('Realtime acknowledgement timed out'),
        );
      }
    });
    try {
      socket.emitWithAck(event, payload, ack: (dynamic response) {
        if (completer.isCompleted) {
          return;
        }
        timer.cancel();
        try {
          final map = _map(response);
          if (map == null) {
            completer.completeError(
              const RealtimeSendException('Invalid realtime acknowledgement'),
            );
          } else {
            completer.complete(map);
          }
        } catch (_) {
          completer.completeError(
            const RealtimeSendException('Invalid realtime acknowledgement'),
          );
        }
      });
    } catch (_) {
      timer.cancel();
      if (!completer.isCompleted) {
        completer.completeError(const RealtimeSendException());
      }
    }
    return completer.future;
  }

  @override
  void dispose() {
    disconnect();
    unawaited(_events.close());
  }

  void _notifyConnection(bool connected) {
    if (_lastNotifiedConnected == connected) {
      return;
    }
    _lastNotifiedConnected = connected;
    _add(RealtimeConnectionChanged(connected));
  }

  void _add(RealtimeEvent event) {
    if (!_events.isClosed) {
      _events.add(event);
    }
  }

  Map<String, dynamic>? _map(dynamic data) {
    if (data is Map<String, dynamic>) {
      return data;
    }
    if (data is Map) {
      return Map<String, dynamic>.from(data);
    }
    return null;
  }

  void _onMessageNew(dynamic data) {
    final map = _map(data);
    if (map == null) {
      return;
    }
    final rawMessage = _map(map['message']);
    if (rawMessage == null) {
      return;
    }
    try {
      _add(
        RealtimeMessageNew(
          conversationId: (map['conversationId'] as String?) ??
              rawMessage['conversationId'] as String? ??
              '',
          message: ChatMessage.fromJson(rawMessage),
        ),
      );
    } catch (_) {
      // Ignore malformed server events.
    }
  }

  void _onMessageDeleted(dynamic data) {
    final map = _map(data);
    if (map == null) {
      return;
    }
    final conversationId = map['conversationId'];
    final messageId = map['messageId'];
    if (conversationId is String && messageId is String) {
      _add(
        RealtimeMessageDeleted(
          conversationId: conversationId,
          messageId: messageId,
        ),
      );
    }
  }

  void _onMessageRead(dynamic data) {
    final map = _map(data);
    if (map == null) {
      return;
    }
    final conversationId = map['conversationId'];
    final readerId = map['readerId'];
    final readAt = map['readAt'];
    final rawIds = map['messageIds'];
    if (conversationId is String && readerId is String && readAt is String) {
      _add(
        RealtimeMessageRead(
          conversationId: conversationId,
          readerId: readerId,
          readAt: readAt,
          messageIds:
              rawIds is List ? rawIds.whereType<String>().toList() : const [],
        ),
      );
    }
  }

  void _onMessageDelivered(dynamic data) {
    final map = _map(data);
    if (map == null) {
      return;
    }
    final conversationId = map['conversationId'];
    final deliveredAt = map['deliveredAt'];
    final rawIds = map['messageIds'];
    if (conversationId is String && deliveredAt is String) {
      _add(
        RealtimeMessageDelivered(
          conversationId: conversationId,
          deliveredAt: deliveredAt,
          messageIds:
              rawIds is List ? rawIds.whereType<String>().toList() : const [],
        ),
      );
    }
  }

  void _onConversationUpdated(dynamic data) {
    final map = _map(data);
    final conversationId = map?['conversationId'];
    if (conversationId is String) {
      _add(RealtimeConversationUpdated(conversationId));
    }
  }

  void _onNotificationNew(dynamic data) {
    final map = _map(data);
    if (map == null) return;
    final raw = map['notification'];
    final notificationMap = raw is Map<String, dynamic>
        ? raw
        : raw is Map
            ? Map<String, dynamic>.from(raw)
            : null;
    if (notificationMap == null) return;
    try {
      _add(RealtimeNotificationNew(AppNotification.fromJson(notificationMap)));
    } catch (_) {
      // Ignore malformed server events.
    }
  }

  void _onPresenceUpdate(dynamic data) {
    final map = _map(data);
    if (map == null) {
      return;
    }
    final userId = map['userId'];
    final status = map['status'];
    if (userId is String && status is String) {
      _add(
        RealtimePresenceUpdate(
          userId: userId,
          online: status == 'online',
          lastSeen:
              map['lastSeen'] is String ? map['lastSeen'] as String : null,
        ),
      );
    }
  }

  void _onGroupMemberAdded(dynamic data) {
    final map = _map(data);
    if (map == null) {
      return;
    }
    final conversationId = map['conversationId'];
    final rawMember = _map(map['member']);
    if (conversationId is String && rawMember != null) {
      try {
        _add(
          RealtimeGroupMemberAdded(
            conversationId: conversationId,
            member: GroupMember.fromJson(rawMember),
          ),
        );
      } catch (_) {
        // Ignore malformed server events.
      }
    }
  }

  void _onGroupMemberRemoved(dynamic data) {
    final map = _map(data);
    if (map == null) {
      return;
    }
    final conversationId = map['conversationId'];
    final userId = map['userId'];
    if (conversationId is String && userId is String) {
      _add(
        RealtimeGroupMemberRemoved(
          conversationId: conversationId,
          userId: userId,
        ),
      );
    }
  }

  void _onCallIncoming(dynamic data) {
    final map = _map(data);
    if (map == null) return;
    final callId = map['callId'];
    final callerId = map['callerId'];
    final type = map['type'];
    if (callId is String && callerId is String && type is String) {
      _add(
        RealtimeCallIncoming(
          callId: callId,
          callerId: callerId,
          type: type,
          callerUsername: map['callerUsername'] is String
              ? map['callerUsername'] as String
              : null,
          callerDisplayName: map['callerDisplayName'] is String
              ? map['callerDisplayName'] as String
              : null,
          callerAvatarUrl: map['callerAvatarUrl'] is String
              ? map['callerAvatarUrl'] as String
              : null,
        ),
      );
    }
  }

  void _onCallAccepted(dynamic data) {
    final map = _map(data);
    final callId = map?['callId'];
    if (callId is String) {
      _add(RealtimeCallAccepted(callId: callId));
    }
  }

  void _onCallDeclined(dynamic data) {
    final map = _map(data);
    final callId = map?['callId'];
    if (callId is String) {
      _add(RealtimeCallDeclined(callId: callId));
    }
  }

  void _onCallEnded(dynamic data) {
    final map = _map(data);
    if (map == null) return;
    final callId = map['callId'];
    if (callId is String) {
      _add(RealtimeCallEnded(callId: callId, reason: map['reason'] as String?));
    }
  }

  void _onCallMissed(dynamic data) {
    final map = _map(data);
    final callId = map?['callId'];
    if (callId is String) {
      _add(RealtimeCallMissed(callId: callId));
    }
  }

  void _onCallFailed(dynamic data) {
    final map = _map(data);
    if (map == null) return;
    final callId = map['callId'];
    if (callId is String) {
      _add(
          RealtimeCallFailed(callId: callId, reason: map['reason'] as String?));
    }
  }

  void _onCallOffer(dynamic data) {
    final map = _map(data);
    if (map == null) return;
    final callId = map['callId'];
    final sdp = map['sdp'];
    if (callId is String && sdp is String) {
      _add(RealtimeCallOffer(callId: callId, sdp: sdp));
    }
  }

  void _onCallAnswer(dynamic data) {
    final map = _map(data);
    if (map == null) return;
    final callId = map['callId'];
    final sdp = map['sdp'];
    if (callId is String && sdp is String) {
      _add(RealtimeCallAnswer(callId: callId, sdp: sdp));
    }
  }

  void _onCallIceCandidate(dynamic data) {
    final map = _map(data);
    if (map == null) return;
    final callId = map['callId'];
    if (callId is String) {
      _add(RealtimeCallIceCandidate(
          callId: callId, candidate: map['candidate']));
    }
  }
}
