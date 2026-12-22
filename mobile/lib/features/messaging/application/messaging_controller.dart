import 'dart:async';
import 'dart:math';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../auth/application/auth_controller.dart';
import '../../auth/application/auth_api.dart';
import '../../auth/application/auth_models.dart';
import 'messaging_api.dart';
import 'messaging_models.dart';
import 'messaging_realtime.dart';
import 'realtime_client.dart';

/// REST client for private messaging. Override in tests.
final messagingApiProvider = Provider<MessagingApi>((ref) => HttpMessagingApi());

final conversationListControllerProvider = StateNotifierProvider.autoDispose<
    ConversationListController, ConversationListState>((ref) {
  return ConversationListController(
    ref.watch(messagingApiProvider),
    ref.watch(authControllerProvider.notifier),
    ref.watch(messagingRealtimeProvider),
  );
});

final chatControllerProvider = StateNotifierProvider.autoDispose
    .family<ChatController, ChatState, String>((ref, conversationId) {
  final user = ref.watch(authControllerProvider).user;
  return ChatController(
    conversationId: conversationId,
    currentUserId: user?.id ?? '',
    currentUser: user,
    api: ref.watch(messagingApiProvider),
    auth: ref.watch(authControllerProvider.notifier),
    realtime: ref.watch(messagingRealtimeProvider),
  );
});

enum MessagingLoadStatus { initial, loading, success, error }

@immutable
class ConversationListState {
  const ConversationListState({
    this.status = MessagingLoadStatus.initial,
    this.conversations = const [],
    this.error,
    this.realtimeConnected = true,
  });

  final MessagingLoadStatus status;
  final List<Conversation> conversations;
  final Object? error;

  /// False while the Socket.IO connection is down or reconnecting.
  final bool realtimeConnected;

  ConversationListState copyWith({
    MessagingLoadStatus? status,
    List<Conversation>? conversations,
    Object? error,
    bool clearError = false,
    bool? realtimeConnected,
  }) {
    return ConversationListState(
      status: status ?? this.status,
      conversations: conversations ?? this.conversations,
      error: clearError ? null : (error ?? this.error),
      realtimeConnected: realtimeConnected ?? this.realtimeConnected,
    );
  }
}

/// State for the Messages tab: conversation list, live updates, and opening
/// a conversation with an accepted connection.
class ConversationListController extends StateNotifier<ConversationListState> {
  ConversationListController(this._api, this._auth, this._realtime)
      : super(const ConversationListState()) {
    _subscription = _realtime.events.listen(_onRealtime);
  }

  final MessagingApi _api;
  final AuthController _auth;
  final MessagingRealtimeManager _realtime;
  StreamSubscription<RealtimeEvent>? _subscription;
  bool _reloading = false;

  Future<void> load({bool silent = false}) async {
    if (!silent) {
      state = state.copyWith(
        status: MessagingLoadStatus.loading,
        clearError: true,
      );
    }
    unawaited(_realtime.ensureConnected());
    try {
      final page = await _auth.withAccessToken(
        (token) => _api.getConversations(token, limit: 50),
      );
      if (!mounted) {
        return;
      }
      state = state.copyWith(
        status: MessagingLoadStatus.success,
        conversations: page.items,
        clearError: true,
      );
    } catch (error) {
      if (!mounted) {
        return;
      }
      if (!silent || state.status != MessagingLoadStatus.success) {
        state = state.copyWith(
          status: MessagingLoadStatus.error,
          error: error,
        );
      }
    }
  }

  /// Open or retrieve the direct conversation with a connection.
  /// Throws on failure so the sheet can show a localized error.
  Future<Conversation> openConversationWith(String userId) async {
    final conversation = await _auth.withAccessToken(
      (token) => _api.openDirectConversation(token, userId),
    );
    if (mounted) {
      unawaited(load(silent: true));
    }
    return conversation;
  }

  Future<void> _reloadSilently() async {
    if (_reloading || state.status != MessagingLoadStatus.success) {
      return;
    }
    _reloading = true;
    try {
      await load(silent: true);
    } finally {
      _reloading = false;
    }
  }

  void _onRealtime(RealtimeEvent event) {
    if (!mounted) {
      return;
    }
    switch (event) {
      case RealtimeConnectionChanged(:final connected):
        state = state.copyWith(realtimeConnected: connected);
        if (connected) {
          unawaited(_reloadSilently());
        }
      case RealtimeAuthExpired():
        unawaited(_realtime.reconnect());
      case RealtimePresenceUpdate(:final userId, :final online, :final lastSeen):
        final updated = [
          for (final conversation in state.conversations)
            if (conversation.otherUser.id == userId)
              conversation.copyWith(
                otherUser: conversation.otherUser.copyWith(
                  online: online,
                  lastSeen: lastSeen,
                ),
              )
            else
              conversation,
        ];
        state = state.copyWith(conversations: updated);
      case RealtimeMessageNew():
      case RealtimeMessageDeleted():
      case RealtimeMessageRead():
      case RealtimeMessageDelivered():
      case RealtimeConversationUpdated():
        unawaited(_reloadSilently());
      default:
        break;
    }
  }

  @override
  void dispose() {
    unawaited(_subscription?.cancel());
    super.dispose();
  }
}

@immutable
class ChatState {
  const ChatState({
    this.status = MessagingLoadStatus.initial,
    this.conversation,
    this.messages = const [],
    this.nextCursor,
    this.error,
    this.sending = false,
    this.loadingOlder = false,
    this.deletingIds = const {},
    this.realtimeConnected = true,
  });

  final MessagingLoadStatus status;
  final Conversation? conversation;

  /// Newest first, matching the API. The list is rendered with reverse: true.
  final List<ChatMessage> messages;
  final String? nextCursor;
  final Object? error;
  final bool sending;
  final bool loadingOlder;
  final Set<String> deletingIds;
  final bool realtimeConnected;

  bool isDeleting(String messageId) => deletingIds.contains(messageId);

  ChatState copyWith({
    MessagingLoadStatus? status,
    Conversation? conversation,
    List<ChatMessage>? messages,
    String? nextCursor,
    bool setNextCursor = false,
    Object? error,
    bool clearError = false,
    bool? sending,
    bool? loadingOlder,
    Set<String>? deletingIds,
    bool? realtimeConnected,
  }) {
    return ChatState(
      status: status ?? this.status,
      conversation: conversation ?? this.conversation,
      messages: messages ?? this.messages,
      nextCursor: setNextCursor ? nextCursor : this.nextCursor,
      error: clearError ? null : (error ?? this.error),
      sending: sending ?? this.sending,
      loadingOlder: loadingOlder ?? this.loadingOlder,
      deletingIds: deletingIds ?? this.deletingIds,
      realtimeConnected: realtimeConnected ?? this.realtimeConnected,
    );
  }
}

/// Chat screen controller: history, pagination, sending, delivery/read
/// indicators, tombstones, and live Socket.IO events for one conversation.
class ChatController extends StateNotifier<ChatState> {
  ChatController({
    required this.conversationId,
    required String currentUserId,
    AuthUser? currentUser,
    required MessagingApi api,
    required AuthController auth,
    required MessagingRealtimeManager realtime,
  })  : _userId = currentUserId,
        _sender = MessageSender(
          id: currentUserId,
          username: currentUser?.username ?? '',
          displayName: currentUser?.displayName ?? '',
        ),
        _api = api,
        _auth = auth,
        _realtime = realtime,
        super(const ChatState()) {
    _subscription = _realtime.events.listen(_onRealtime);
  }

  final String conversationId;
  final String _userId;
  final MessageSender _sender;
  final MessagingApi _api;
  final AuthController _auth;
  final MessagingRealtimeManager _realtime;
  StreamSubscription<RealtimeEvent>? _subscription;
  final Random _random = Random();
  bool _markingRead = false;
  bool _pendingRead = false;

  Future<void> load() => _fetch(showLoading: true);

  Future<void> _fetch({required bool showLoading}) async {
    if (showLoading) {
      state = state.copyWith(
        status: MessagingLoadStatus.loading,
        clearError: true,
      );
    }
    unawaited(_realtime.ensureConnected());
    try {
      final results = await _auth.withAccessToken(
        (token) => Future.wait<Object>([
          _api.getConversation(token, conversationId),
          _api.getMessages(token, conversationId, limit: 30),
        ]),
      );
      if (!mounted) {
        return;
      }
      final conversation = results[0] as Conversation;
      final page = results[1] as MessagePage;
      state = state.copyWith(
        status: MessagingLoadStatus.success,
        conversation: conversation,
        messages: showLoading ? page.items : _mergeMessages(page.items),
        nextCursor: page.nextCursor,
        setNextCursor: true,
        clearError: true,
      );
      unawaited(_markReadIfNeeded());
    } catch (error) {
      if (!mounted) {
        return;
      }
      if (showLoading || state.status != MessagingLoadStatus.success) {
        state = state.copyWith(
          status: MessagingLoadStatus.error,
          error: error,
        );
      }
    }
  }

  List<ChatMessage> _mergeMessages(List<ChatMessage> fetched) {
    final ids = fetched.map((message) => message.id).toSet();
    final eventIds = fetched
        .map((message) => message.clientEventId)
        .whereType<String>()
        .toSet();
    final merged = [
      ...fetched,
      ...state.messages.where(
        (message) =>
            !ids.contains(message.id) &&
            (message.clientEventId == null ||
                !eventIds.contains(message.clientEventId)),
      ),
    ];
    merged.sort((a, b) {
      final diff = _timeOf(b.createdAt).compareTo(_timeOf(a.createdAt));
      return diff != 0 ? diff : b.id.compareTo(a.id);
    });
    return merged;
  }

  Future<void> loadOlder() async {
    final cursor = state.nextCursor;
    if (state.loadingOlder ||
        cursor == null ||
        state.status != MessagingLoadStatus.success) {
      return;
    }
    state = state.copyWith(loadingOlder: true);
    try {
      final page = await _auth.withAccessToken(
        (token) => _api.getMessages(
          token,
          conversationId,
          limit: 30,
          cursor: cursor,
        ),
      );
      if (!mounted) {
        return;
      }
      final existingIds = state.messages.map((message) => message.id).toSet();
      final older = page.items
          .where((message) => !existingIds.contains(message.id))
          .toList();
      state = state.copyWith(
        loadingOlder: false,
        messages: [...state.messages, ...older],
        nextCursor: page.nextCursor,
        setNextCursor: true,
      );
    } catch (_) {
      if (mounted) {
        state = state.copyWith(loadingOlder: false);
      }
    }
  }

  /// Sends a text message. Returns null on success or the error object.
  ///
  /// The message is shown immediately in a sending state. It is sent over
  /// Socket.IO when connected, with an idempotent REST fallback when the
  /// socket cannot acknowledge. A failed message stays in the list and can
  /// be retried with the same clientEventId.
  Future<Object?> sendMessage(String text) async {
    final body = text.trim();
    if (body.isEmpty || state.sending) {
      return null;
    }
    final eventId =
        'app-${DateTime.now().microsecondsSinceEpoch}-${_random.nextInt(0x7fffffff)}';
    final local = ChatMessage(
      id: 'local:$eventId',
      conversationId: conversationId,
      sender: _sender,
      body: body,
      createdAt: DateTime.now().toUtc().toIso8601String(),
      status: MessageDeliveryStatus.sending,
      clientEventId: eventId,
    );
    state = state.copyWith(
      sending: true,
      messages: [local, ...state.messages],
    );
    return _deliver(local, body, eventId);
  }

  /// Retries a failed optimistic message with its original clientEventId so a
  /// message that reached the server is not duplicated.
  Future<Object?> retryMessage(ChatMessage message) async {
    final eventId = message.clientEventId;
    final body = message.body?.trim() ?? '';
    if (!message.isLocal ||
        message.status != MessageDeliveryStatus.failed ||
        eventId == null ||
        eventId.isEmpty ||
        body.isEmpty ||
        state.sending) {
      return null;
    }
    final retrying = message.withStatus(MessageDeliveryStatus.sending);
    state = state.copyWith(
      sending: true,
      messages: [
        for (final item in state.messages)
          if (item.id == message.id) retrying else item,
      ],
    );
    return _deliver(retrying, body, eventId);
  }

  Future<Object?> _deliver(
    ChatMessage local,
    String body,
    String eventId,
  ) async {
    try {
      ChatMessage? message;
      if (_realtime.isConnected) {
        try {
          final ack = await _realtime.client.sendWithAck(
            'message:send',
            {
              'conversationId': conversationId,
              'body': body,
              'clientEventId': eventId,
            },
          );
          if (ack['ok'] == true) {
            final data = ack['data'];
            if (data is Map) {
              message = ChatMessage.fromJson(Map<String, dynamic>.from(data));
            }
          } else {
            throw _socketError(ack['error']);
          }
        } on RealtimeSendException {
          // Transport failed or timed out: REST is idempotent by clientEventId.
          message = await _sendViaRest(body, eventId);
        }
      } else {
        message = await _sendViaRest(body, eventId);
      }
      if (!mounted) {
        return null;
      }
      if (message != null) {
        _upsertServerMessage(message);
      }
      state = state.copyWith(sending: false);
      return null;
    } catch (error) {
      if (!mounted) {
        return error;
      }
      _setLocalStatus(local.id, MessageDeliveryStatus.failed);
      state = state.copyWith(sending: false);
      return error;
    }
  }

  Future<ChatMessage> _sendViaRest(String body, String eventId) {
    return _auth.withAccessToken(
      (token) => _api.sendMessage(
        token,
        conversationId,
        body: body,
        clientEventId: eventId,
      ),
    );
  }

  AuthApiException _socketError(Object? raw) {
    String? code;
    String? message;
    if (raw is Map) {
      final value = raw['code'];
      if (value is String) code = value;
      final text = raw['message'];
      if (text is String) message = text;
    }
    final error = switch (code) {
      'TOKEN_EXPIRED' ||
      'SESSION_REVOKED' ||
      'UNAUTHORIZED' ||
      'INVALID_TOKEN' =>
        AuthError.sessionExpired,
      'VALIDATION_ERROR' => AuthError.validation,
      _ => AuthError.unknown,
    };
    return AuthApiException(error, code: code, message: message);
  }

  void _setLocalStatus(String messageId, MessageDeliveryStatus status) {
    if (!mounted) {
      return;
    }
    state = state.copyWith(
      messages: [
        for (final item in state.messages)
          if (item.id == messageId) item.withStatus(status) else item,
      ],
    );
  }

  /// Deletes one of my messages (tombstone). Returns null on success or the
  /// error object.
  Future<Object?> deleteMessage(String messageId) async {
    if (state.deletingIds.contains(messageId)) {
      return null;
    }
    state = state.copyWith(
      deletingIds: {...state.deletingIds, messageId},
    );
    try {
      final tombstone = await _auth.withAccessToken(
        (token) => _api.deleteMessage(token, messageId),
      );
      if (!mounted) {
        return null;
      }
      _applyDeleted(messageId, tombstone.deletedAt);
      state = state.copyWith(
        deletingIds: {...state.deletingIds}..remove(messageId),
      );
      return null;
    } catch (error) {
      if (mounted) {
        state = state.copyWith(
          deletingIds: {...state.deletingIds}..remove(messageId),
        );
      }
      return error;
    }
  }

  Future<void> _markReadIfNeeded() async {
    final hasUnread = state.messages.any(
      (message) =>
          !message.isMine(_userId) &&
          !message.deleted &&
          message.status != MessageDeliveryStatus.read,
    );
    if (hasUnread) {
      await _markRead();
    }
  }

  Future<void> _markRead() async {
    if (_markingRead) {
      _pendingRead = true;
      return;
    }
    _markingRead = true;
    try {
      await _auth.withAccessToken(
        (token) => _api.markRead(token, conversationId),
      );
    } catch (_) {
      // Read receipts retry on the next incoming message or screen reload.
    } finally {
      _markingRead = false;
      if (_pendingRead && mounted) {
        _pendingRead = false;
        unawaited(_markRead());
      }
    }
  }

  void _upsertServerMessage(ChatMessage message) {
    if (!mounted) {
      return;
    }
    final index = state.messages.indexWhere(
      (existing) =>
          existing.id == message.id ||
          (message.clientEventId != null &&
              existing.clientEventId == message.clientEventId &&
              existing.isMine(_userId)),
    );
    final next = [...state.messages];
    if (index >= 0) {
      next[index] = message;
    } else {
      next.insert(0, message);
    }
    state = state.copyWith(
      messages: next,
      conversation: _conversationWithLastMessage(state.conversation, message),
    );
  }

  Conversation? _conversationWithLastMessage(
    Conversation? conversation,
    ChatMessage message,
  ) {
    if (conversation == null) {
      return null;
    }
    return conversation.copyWith(
      lastMessage: ConversationLastMessage(
        id: message.id,
        body: message.deleted ? null : message.body,
        senderId: message.sender.id,
        createdAt: message.createdAt,
        deleted: message.deleted,
      ),
      updatedAt: message.createdAt,
    );
  }

  void _applyDeleted(String messageId, String? at) {
    final messages = [
      for (final message in state.messages)
        if (message.id == messageId) message.asDeleted(at: at) else message,
    ];
    var conversation = state.conversation;
    final last = conversation?.lastMessage;
    if (conversation != null && last != null && last.id == messageId) {
      conversation = conversation.copyWith(
        lastMessage: ConversationLastMessage(
          id: last.id,
          body: null,
          senderId: last.senderId,
          createdAt: last.createdAt,
          deleted: true,
        ),
      );
    }
    state = state.copyWith(messages: messages, conversation: conversation);
  }

  void _applyRead(List<String> messageIds, String readAt) {
    final ids = messageIds.toSet();
    state = state.copyWith(
      messages: [
        for (final message in state.messages)
          if (ids.contains(message.id) && message.isMine(_userId))
            message.markRead(readAt)
          else
            message,
      ],
    );
  }

  void _applyDelivered(List<String> messageIds, String deliveredAt) {
    final ids = messageIds.toSet();
    state = state.copyWith(
      messages: [
        for (final message in state.messages)
          if (ids.contains(message.id) && message.isMine(_userId))
            message.markDelivered(deliveredAt)
          else
            message,
      ],
    );
  }

  void _onRealtime(RealtimeEvent event) {
    if (!mounted) {
      return;
    }
    switch (event) {
      case RealtimeConnectionChanged(:final connected):
        state = state.copyWith(realtimeConnected: connected);
        if (connected && state.status == MessagingLoadStatus.success) {
          unawaited(_fetch(showLoading: false));
        }
      case RealtimeAuthExpired():
        unawaited(_realtime.reconnect());
      case RealtimeMessageNew(:final conversationId, :final message):
        if (conversationId != this.conversationId) {
          return;
        }
        final alreadyExists = state.messages.any(
          (existing) =>
              existing.id == message.id ||
              (message.clientEventId != null &&
                  existing.clientEventId == message.clientEventId),
        );
        if (!alreadyExists) {
          _upsertServerMessage(message);
        }
        if (!message.isMine(_userId) && !message.deleted) {
          unawaited(_markRead());
        }
      case RealtimeMessageDeleted(
          :final conversationId,
          :final messageId,
        ):
        if (conversationId != this.conversationId) {
          return;
        }
        _applyDeleted(messageId, null);
      case RealtimeMessageRead(
          :final conversationId,
          :final readerId,
          :final messageIds,
          :final readAt,
        ):
        if (conversationId != this.conversationId || readerId == _userId) {
          return;
        }
        _applyRead(messageIds, readAt);
      case RealtimeMessageDelivered(
          :final conversationId,
          :final messageIds,
          :final deliveredAt,
        ):
        if (conversationId != this.conversationId) {
          return;
        }
        _applyDelivered(messageIds, deliveredAt);
      case RealtimePresenceUpdate(:final userId, :final online, :final lastSeen):
        final conversation = state.conversation;
        if (conversation == null || conversation.otherUser.id != userId) {
          return;
        }
        state = state.copyWith(
          conversation: conversation.copyWith(
            otherUser: conversation.otherUser.copyWith(
              online: online,
              lastSeen: lastSeen,
            ),
          ),
        );
      case RealtimeConversationUpdated():
        break;
      default:
        break;
    }
  }

  DateTime _timeOf(String iso) {
    return DateTime.tryParse(iso) ?? DateTime.fromMillisecondsSinceEpoch(0);
  }

  @override
  void dispose() {
    unawaited(_subscription?.cancel());
    super.dispose();
  }
}
