import 'dart:async';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../auth/application/auth_api.dart';
import '../../auth/application/auth_controller.dart';
import '../../auth/application/auth_models.dart';
import 'groups_api.dart';
import 'group_models.dart';
import 'messaging_controller.dart';
import 'messaging_api.dart';
import 'messaging_models.dart';
import 'messaging_realtime.dart';
import 'realtime_client.dart';

/// REST client for groups. Override in tests.
final groupsApiProvider = Provider<GroupsApi>((ref) => HttpGroupsApi());

final groupListControllerProvider = StateNotifierProvider.autoDispose<
    GroupListController, GroupListState>((ref) {
  return GroupListController(
    ref.watch(groupsApiProvider),
    ref.watch(authControllerProvider.notifier),
    ref.watch(messagingRealtimeProvider),
  );
});

final groupChatControllerProvider = StateNotifierProvider.autoDispose
    .family<GroupChatController, GroupChatState, String>((ref, groupId) {
  return GroupChatController(
    groupId: groupId,
    currentUserId: ref.watch(authControllerProvider).user?.id ?? '',
    groupsApi: ref.watch(groupsApiProvider),
    messagingApi: ref.watch(messagingApiProvider),
    auth: ref.watch(authControllerProvider.notifier),
    realtime: ref.watch(messagingRealtimeProvider),
  );
});

enum GroupLoadStatus { initial, loading, success, error }

@immutable
class GroupListState {
  const GroupListState({
    this.status = GroupLoadStatus.initial,
    this.groups = const [],
    this.error,
    this.realtimeConnected = true,
  });

  final GroupLoadStatus status;
  final List<Group> groups;
  final Object? error;
  final bool realtimeConnected;

  GroupListState copyWith({
    GroupLoadStatus? status,
    List<Group>? groups,
    Object? error,
    bool clearError = false,
    bool? realtimeConnected,
  }) {
    return GroupListState(
      status: status ?? this.status,
      groups: groups ?? this.groups,
      error: clearError ? null : (error ?? this.error),
      realtimeConnected: realtimeConnected ?? this.realtimeConnected,
    );
  }
}

class GroupListController extends StateNotifier<GroupListState> {
  GroupListController(this._api, this._auth, this._realtime)
      : super(const GroupListState()) {
    _subscription = _realtime.events.listen(_onRealtime);
  }

  final GroupsApi _api;
  final AuthController _auth;
  final MessagingRealtimeManager _realtime;
  StreamSubscription<RealtimeEvent>? _subscription;
  bool _reloading = false;

  Future<void> load({bool silent = false}) async {
    if (!silent) {
      state = state.copyWith(status: GroupLoadStatus.loading, clearError: true);
    }
    unawaited(_realtime.ensureConnected());
    try {
      final page = await _auth.withAccessToken(
        (token) => _api.getGroups(token, limit: 50),
      );
      if (!mounted) {
        return;
      }
      state = state.copyWith(
        status: GroupLoadStatus.success,
        groups: page.items,
        clearError: true,
      );
    } catch (error) {
      if (!mounted) {
        return;
      }
      if (!silent || state.status != GroupLoadStatus.success) {
        state = state.copyWith(status: GroupLoadStatus.error, error: error);
      }
    }
  }

  Future<void> _reloadSilently() async {
    if (_reloading || state.status != GroupLoadStatus.success) {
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
      case RealtimeGroupMemberAdded():
      case RealtimeGroupMemberRemoved():
      case RealtimeConversationUpdated():
      case RealtimeMessageNew():
      case RealtimeMessageDeleted():
        // Reload even when the group is not in the list yet, so a newly
        // created or newly joined group appears without a manual refresh.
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
class GroupChatState {
  const GroupChatState({
    this.status = GroupLoadStatus.initial,
    this.group,
    this.messages = const [],
    this.nextCursor,
    this.error,
    this.sending = false,
    this.loadingOlder = false,
    this.deletingIds = const {},
    this.realtimeConnected = true,
  });

  final GroupLoadStatus status;
  final Group? group;
  final List<ChatMessage> messages;
  final String? nextCursor;
  final Object? error;
  final bool sending;
  final bool loadingOlder;
  final Set<String> deletingIds;
  final bool realtimeConnected;

  bool isDeleting(String messageId) => deletingIds.contains(messageId);

  GroupChatState copyWith({
    GroupLoadStatus? status,
    Group? group,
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
    return GroupChatState(
      status: status ?? this.status,
      group: group ?? this.group,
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

class GroupChatController extends StateNotifier<GroupChatState> {
  GroupChatController({
    required this.groupId,
    required String currentUserId,
    required GroupsApi groupsApi,
    required MessagingApi messagingApi,
    required AuthController auth,
    required MessagingRealtimeManager realtime,
  })  : _userId = currentUserId,
        _groupsApi = groupsApi,
        _messagingApi = messagingApi,
        _auth = auth,
        _realtime = realtime,
        super(const GroupChatState()) {
    _subscription = _realtime.events.listen(_onRealtime);
  }

  final String groupId;
  final String _userId;
  final GroupsApi _groupsApi;
  final MessagingApi _messagingApi;
  final AuthController _auth;
  final MessagingRealtimeManager _realtime;
  StreamSubscription<RealtimeEvent>? _subscription;
  final Random _random = Random();
  bool _markingRead = false;

  Future<void> load() => _fetch(showLoading: true);

  Future<void> _fetch({required bool showLoading}) async {
    if (showLoading) {
      state = state.copyWith(status: GroupLoadStatus.loading, clearError: true);
    }
    unawaited(_realtime.ensureConnected());
    unawaited(_joinRealtimeRoom());
    try {
      final results = await _auth.withAccessToken(
        (token) => Future.wait<Object>([
          _groupsApi.getGroup(token, groupId),
          _messagingApi.getMessages(token, groupId, limit: 30),
        ]),
      );
      if (!mounted) {
        return;
      }
      final group = results[0] as Group;
      final page = results[1] as MessagePage;
      state = state.copyWith(
        status: GroupLoadStatus.success,
        group: group,
        // Always merge so a realtime message that arrived while the initial
        // fetch was in flight is not dropped.
        messages: _mergeMessages(page.items),
        nextCursor: page.nextCursor,
        setNextCursor: true,
        clearError: true,
      );
      unawaited(_markReadIfNeeded());
    } catch (error) {
      if (!mounted) {
        return;
      }
      if (showLoading || state.status != GroupLoadStatus.success) {
        state = state.copyWith(status: GroupLoadStatus.error, error: error);
      }
    }
  }

  List<ChatMessage> _mergeMessages(List<ChatMessage> fetched) {
    final ids = fetched.map((m) => m.id).toSet();
    final merged = [
      ...fetched,
      ...state.messages.where((m) => !ids.contains(m.id)),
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
        state.status != GroupLoadStatus.success) {
      return;
    }
    state = state.copyWith(loadingOlder: true);
    try {
      final page = await _auth.withAccessToken(
        (token) => _messagingApi.getMessages(
          token,
          groupId,
          limit: 30,
          cursor: cursor,
        ),
      );
      if (!mounted) {
        return;
      }
      final existingIds = state.messages.map((m) => m.id).toSet();
      final older = page.items
          .where((m) => !existingIds.contains(m.id))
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

  Future<Object?> sendMessage(String text) async {
    final body = text.trim();
    if (body.isEmpty || state.sending) {
      return null;
    }
    state = state.copyWith(sending: true);
    final eventId =
        'app-${DateTime.now().microsecondsSinceEpoch}-${_random.nextInt(0x7fffffff)}';
    try {
      ChatMessage? message;
      if (_realtime.isConnected) {
        try {
          final ack = await _realtime.client.sendWithAck(
            'message:send',
            {
              'conversationId': groupId,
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
        _insertMessage(message);
      }
      state = state.copyWith(sending: false);
      return null;
    } catch (error) {
      if (mounted) {
        state = state.copyWith(sending: false);
      }
      return error;
    }
  }

  Future<ChatMessage> _sendViaRest(String body, String eventId) {
    return _auth.withAccessToken(
      (token) => _messagingApi.sendMessage(
        token,
        groupId,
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

  Future<void> _joinRealtimeRoom() async {
    if (!_realtime.isConnected) {
      return;
    }
    try {
      await _realtime.client.sendWithAck(
        'conversation:join',
        {'conversationId': groupId},
        timeout: const Duration(seconds: 5),
      );
    } catch (_) {
      // Membership is also checked and joined by the server on connect.
    }
  }

  Future<Object?> deleteMessage(String messageId) async {
    if (state.deletingIds.contains(messageId)) {
      return null;
    }
    state = state.copyWith(deletingIds: {...state.deletingIds, messageId});
    try {
      final tombstone = await _auth.withAccessToken(
        (token) => _messagingApi.deleteMessage(token, messageId),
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
      (m) => m.sender.id != _userId && !m.deleted,
    );
    if (hasUnread) {
      await _markRead();
    }
  }

  Future<void> _markRead() async {
    if (_markingRead) {
      return;
    }
    _markingRead = true;
    try {
      await _auth.withAccessToken(
        (token) => _messagingApi.markRead(token, groupId),
      );
    } catch (_) {
      // Retry later.
    } finally {
      _markingRead = false;
    }
  }

  void _insertMessage(ChatMessage message) {
    if (state.messages.any((m) => m.id == message.id)) {
      return;
    }
    final merged = [message, ...state.messages];
    merged.sort((a, b) {
      final diff = _timeOf(b.createdAt).compareTo(_timeOf(a.createdAt));
      return diff != 0 ? diff : b.id.compareTo(a.id);
    });
    state = state.copyWith(messages: merged);
  }

  void _applyDeleted(String messageId, String? at) {
    final messages = [
      for (final m in state.messages)
        if (m.id == messageId) m.asDeleted(at: at) else m,
    ];
    state = state.copyWith(messages: messages);
  }

  void _onRealtime(RealtimeEvent event) {
    if (!mounted) {
      return;
    }
    switch (event) {
      case RealtimeConnectionChanged(:final connected):
        state = state.copyWith(realtimeConnected: connected);
        if (connected && state.status == GroupLoadStatus.success) {
          unawaited(_fetch(showLoading: false));
        }
      case RealtimeAuthExpired():
        unawaited(_realtime.reconnect());
      case RealtimeMessageNew(:final conversationId, :final message):
        if (conversationId != groupId) {
          return;
        }
        if (state.messages.any((m) => m.id == message.id)) {
          return;
        }
        _insertMessage(message);
        if (!message.isMine(_userId) && !message.deleted) {
          unawaited(_markRead());
        }
      case RealtimeMessageDeleted(:final conversationId, :final messageId):
        if (conversationId != groupId) {
          return;
        }
        _applyDeleted(messageId, null);
      case RealtimeGroupMemberAdded(:final conversationId, :final member):
        if (conversationId != groupId) {
          return;
        }
        final group = state.group;
        if (group != null) {
          final members = [...?group.members, member];
          state = state.copyWith(
            group: group.copyWith(
              members: members,
              memberCount: members.length,
            ),
          );
        }
      case RealtimeGroupMemberRemoved(:final conversationId, :final userId):
        if (conversationId != groupId) {
          return;
        }
        if (userId == _userId) {
          // Removed from group: no access.
          state = state.copyWith(status: GroupLoadStatus.error, error: null);
          return;
        }
        final group = state.group;
        if (group != null && group.members != null) {
          final members =
              group.members!.where((m) => m.id != userId).toList();
          state = state.copyWith(
            group: group.copyWith(
              members: members,
              memberCount: members.length,
            ),
          );
        }
      case RealtimeConversationUpdated(:final conversationId):
        if (conversationId == groupId) {
          unawaited(_fetch(showLoading: false));
        }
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