import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../auth/application/auth_controller.dart';
import '../../messaging/application/messaging_realtime.dart';
import '../../messaging/application/realtime_client.dart';
import 'notifications_api.dart';
import 'notifications_models.dart';

/// REST client for notifications. Override in tests.
final notificationsApiProvider = Provider<NotificationsApi>(
  (ref) => HttpNotificationsApi(),
);

/// Shared notification state for the home badge and the notifications screen.
final notificationsControllerProvider =
    StateNotifierProvider<NotificationsController, NotificationsState>((ref) {
  return NotificationsController(
    ref.watch(notificationsApiProvider),
    ref.watch(authControllerProvider.notifier),
    ref.watch(messagingRealtimeProvider),
  );
});

enum NotificationsStatus { initial, loading, success, error }

@immutable
class NotificationsState {
  const NotificationsState({
    this.status = NotificationsStatus.initial,
    this.items = const [],
    this.nextCursor,
    this.unreadCount = 0,
    this.loadingMore = false,
    this.markingAll = false,
    this.busyIds = const {},
    this.error,
  });

  final NotificationsStatus status;
  final List<AppNotification> items;
  final String? nextCursor;
  final int unreadCount;
  final bool loadingMore;
  final bool markingAll;
  final Set<String> busyIds;
  final Object? error;

  NotificationsState copyWith({
    NotificationsStatus? status,
    List<AppNotification>? items,
    String? nextCursor,
    bool setNextCursor = false,
    int? unreadCount,
    bool? loadingMore,
    bool? markingAll,
    Set<String>? busyIds,
    Object? error,
    bool clearError = false,
  }) {
    return NotificationsState(
      status: status ?? this.status,
      items: items ?? this.items,
      nextCursor: setNextCursor ? nextCursor : this.nextCursor,
      unreadCount: unreadCount ?? this.unreadCount,
      loadingMore: loadingMore ?? this.loadingMore,
      markingAll: markingAll ?? this.markingAll,
      busyIds: busyIds ?? this.busyIds,
      error: clearError ? null : (error ?? this.error),
    );
  }
}

class NotificationsController extends StateNotifier<NotificationsState> {
  NotificationsController(this._api, this._auth, this._realtime)
      : super(const NotificationsState()) {
    _subscription = _realtime.events.listen(_onRealtime);
  }

  final NotificationsApi _api;
  final AuthController _auth;
  final MessagingRealtimeManager _realtime;
  StreamSubscription<RealtimeEvent>? _subscription;

  /// Open the shared realtime socket so new notifications arrive live.
  void connectRealtime() {
    unawaited(_realtime.ensureConnected());
  }

  Future<void> load({bool silent = false}) async {
    if (!silent) {
      state = state.copyWith(
        status: NotificationsStatus.loading,
        clearError: true,
      );
    }
    try {
      final page = await _auth.withAccessToken(
        (token) => _api.getNotifications(
          token,
          limit: 20,
          excludeTypes: const ['message_received'],
        ),
      );
      if (!mounted) return;
      state = state.copyWith(
        status: NotificationsStatus.success,
        items: page.items,
        nextCursor: page.nextCursor,
        setNextCursor: true,
        unreadCount: page.unreadCount,
        clearError: true,
      );
    } catch (error) {
      if (!mounted) return;
      if (!silent || state.status != NotificationsStatus.success) {
        state = state.copyWith(
          status: NotificationsStatus.error,
          error: error,
        );
      }
    }
  }

  Future<void> refresh() => load(silent: true);

  Future<void> loadMore() async {
    final cursor = state.nextCursor;
    if (cursor == null ||
        state.loadingMore ||
        state.status != NotificationsStatus.success) {
      return;
    }
    state = state.copyWith(loadingMore: true);
    try {
      final page = await _auth.withAccessToken(
        (token) => _api.getNotifications(
          token,
          limit: 20,
          cursor: cursor,
          excludeTypes: const ['message_received'],
        ),
      );
      if (!mounted) return;
      final known = state.items.map((item) => item.id).toSet();
      final merged = [
        ...state.items,
        ...page.items.where((item) => !known.contains(item.id)),
      ];
      state = state.copyWith(
        items: merged,
        nextCursor: page.nextCursor,
        setNextCursor: true,
        unreadCount: page.unreadCount,
        loadingMore: false,
      );
    } catch (error) {
      if (!mounted) return;
      state = state.copyWith(loadingMore: false, error: error);
    }
  }

  Future<void> markRead(String notificationId) async {
    final existing = state.items.where((item) => item.id == notificationId);
    if (existing.isEmpty || existing.first.isRead) {
      return;
    }
    if (state.busyIds.contains(notificationId)) return;
    state = state.copyWith(busyIds: {...state.busyIds, notificationId});
    try {
      final updated = await _auth.withAccessToken(
        (token) => _api.markRead(token, notificationId),
      );
      if (!mounted) return;
      final items = [
        for (final item in state.items)
          if (item.id == notificationId) updated else item,
      ];
      final wasUnread = items.any(
        (item) => item.id == notificationId && item.isRead,
      );
      state = state.copyWith(
        items: items,
        unreadCount: wasUnread
            ? (state.unreadCount > 0 ? state.unreadCount - 1 : 0)
            : state.unreadCount,
        busyIds: {...state.busyIds}..remove(notificationId),
      );
    } catch (_) {
      if (mounted) {
        state =
            state.copyWith(busyIds: {...state.busyIds}..remove(notificationId));
      }
      rethrow;
    }
  }

  Future<void> markAllRead() async {
    if (state.markingAll || state.unreadCount == 0) return;
    state = state.copyWith(markingAll: true);
    try {
      await _auth.withAccessToken((token) => _api.markAllRead(token));
      if (!mounted) return;
      final readAt = DateTime.now().toUtc().toIso8601String();
      state = state.copyWith(
        items: [
          for (final item in state.items)
            item.isRead ? item : item.copyWith(readAt: readAt),
        ],
        unreadCount: 0,
        markingAll: false,
      );
    } catch (_) {
      if (mounted) {
        state = state.copyWith(markingAll: false);
      }
      rethrow;
    }
  }

  /// Register a push endpoint for the signed-in user's device.
  Future<PushDevice> registerDevice({
    required String provider,
    required String endpoint,
  }) {
    return _auth.withAccessToken(
      (token) => _api.registerDevice(
        token,
        provider: provider,
        endpoint: endpoint,
      ),
    );
  }

  Future<void> removeDevice(String deviceId) {
    return _auth.withAccessToken(
      (token) => _api.deleteDevice(token, deviceId),
    );
  }

  void _onRealtime(RealtimeEvent event) {
    if (!mounted) return;
    if (event is! RealtimeNotificationNew) return;
    final notification = event.notification;
    if (notification.type == 'message_received') return;
    if (state.items.any((item) => item.id == notification.id)) {
      return;
    }
    final items = [notification, ...state.items];
    final trimmed = items.length > 100 ? items.sublist(0, 100) : items;
    state = state.copyWith(
      status: NotificationsStatus.success,
      items: trimmed,
      unreadCount:
          notification.isRead ? state.unreadCount : state.unreadCount + 1,
      clearError: true,
    );
  }

  @override
  void dispose() {
    unawaited(_subscription?.cancel());
    super.dispose();
  }
}
