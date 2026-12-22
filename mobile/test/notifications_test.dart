import 'dart:async';
import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lemonlink/app.dart';
import 'package:lemonlink/core/localization/locale_provider.dart';
import 'package:lemonlink/core/theme/theme_mode_provider.dart';
import 'package:lemonlink/features/auth/application/auth_api.dart';
import 'package:lemonlink/features/auth/application/auth_controller.dart';
import 'package:lemonlink/features/auth/application/auth_models.dart';
import 'package:lemonlink/features/auth/application/token_store.dart';
import 'package:lemonlink/features/exchange/application/exchange_api.dart';
import 'package:lemonlink/features/exchange/application/exchange_controller.dart';
import 'package:lemonlink/features/exchange/application/exchange_models.dart';
import 'package:lemonlink/features/exchange/lemon_exchange_screen.dart';
import 'package:lemonlink/features/messaging/application/messaging_realtime.dart';
import 'package:lemonlink/features/messaging/application/realtime_client.dart';
import 'package:lemonlink/features/notifications/application/notifications_api.dart';
import 'package:lemonlink/features/notifications/application/notifications_controller.dart';
import 'package:lemonlink/features/notifications/application/notifications_models.dart';
import 'package:lemonlink/features/notifications/application/notifications_text.dart';
import 'package:lemonlink/features/profile/application/profile_api.dart';
import 'package:lemonlink/features/profile/application/profile_controller.dart';
import 'package:lemonlink/features/profile/application/profile_image_picker.dart';
import 'package:lemonlink/features/profile/application/profile_models.dart';
import 'package:lemonlink/features/stories/application/stories_api.dart';
import 'package:lemonlink/features/stories/application/stories_controller.dart';
import 'package:lemonlink/features/stories/application/stories_models.dart';
import 'package:lemonlink/l10n/generated/app_localizations.dart';

class TestTokenStore implements TokenStore {
  TestTokenStore([this.tokens]);

  AuthTokens? tokens;

  @override
  Future<void> clear() async => tokens = null;

  @override
  Future<AuthTokens?> read() async => tokens;

  @override
  Future<void> write(AuthTokens value) async => tokens = value;
}

const _user = AuthUser(
  id: 'user-selam',
  username: 'selam',
  displayName: 'Selam Tadesse',
  email: 'selam@example.com',
);

class TestAuthApi implements AuthApi {
  @override
  Future<AuthSession> login({
    required String identifier,
    required String password,
  }) async =>
      _session();

  @override
  Future<AuthSession> register({
    required String username,
    String? email,
    String? phone,
    required String password,
    required String dateOfBirth,
    required String displayName,
  }) async =>
      _session();

  @override
  Future<AuthSession> refresh(String refreshToken) async => _session();

  @override
  Future<void> logout(String accessToken) async {}

  @override
  Future<AuthUser> getMe(String accessToken) async => _user;

  @override
  Future<AuthUser> updateMe(
    String accessToken, {
    String? displayName,
    String? bio,
    String? locale,
  }) async =>
      _user;

  AuthSession _session() => const AuthSession(
        user: _user,
        tokens: AuthTokens(accessToken: 'access-1', refreshToken: 'refresh-1'),
      );
}

class _StaticProfileApi implements ProfileApi {
  static const _profile = MyProfile(
    id: 'user-selam',
    username: 'selam',
    displayName: 'Selam Tadesse',
    locale: 'en',
  );

  @override
  Future<MyProfile> getMyProfile(String accessToken) async => _profile;

  @override
  Future<MyProfile> createMyProfile(
    String accessToken, {
    required String displayName,
    String? bio,
    String locale = 'en',
  }) async =>
      _profile;

  @override
  Future<MyProfile> updateMyProfile(
    String accessToken, {
    String? displayName,
    String? bio,
    String? locale,
  }) async =>
      _profile;

  @override
  Future<MyProfile> uploadAvatar(
    String accessToken,
    List<int> bytes,
    String filename,
  ) async =>
      _profile;

  @override
  Future<PublicProfile> getPublicProfile(
    String accessToken,
    String username,
  ) async =>
      throw const AuthApiException(
        AuthError.notFound,
        code: 'PROFILE_NOT_FOUND',
      );
}

class _NoopImagePicker implements ProfileImagePicker {
  @override
  Future<PickedProfileImage?> pickImage() async => null;
}

class _EmptyStoriesApi implements StoriesApi {
  @override
  Future<StoryFeed> getStories(String accessToken) async =>
      const StoryFeed(groups: []);

  @override
  Future<Story> createStory(
    String accessToken, {
    String? caption,
    String? mediaUrl,
    String visibility = 'public',
  }) =>
      throw UnimplementedError();

  @override
  Future<void> deleteStory(String accessToken, String storyId) async {}

  @override
  Future<String> uploadMedia(
    String accessToken,
    Uint8List bytes,
    String filename,
  ) =>
      throw UnimplementedError();
}

class _EmptyExchangeApi implements ExchangeApi {
  @override
  Future<LemonExchange> sendLemon(
    String accessToken, {
    required String recipientId,
    String? message,
  }) async =>
      throw UnimplementedError();

  @override
  Future<ExchangePage> getExchanges(
    String accessToken, {
    ExchangeDirection? direction,
    ExchangeStatus? status,
    int limit = 20,
    String? cursor,
  }) async =>
      const ExchangePage(items: []);

  @override
  Future<LemonExchange> getExchange(String accessToken, String id) async =>
      throw UnimplementedError();

  @override
  Future<LemonExchange> acceptExchange(String accessToken, String id) async =>
      throw UnimplementedError();

  @override
  Future<LemonExchange> declineExchange(String accessToken, String id) async =>
      throw UnimplementedError();

  @override
  Future<LemonExchange> cancelExchange(String accessToken, String id) async =>
      throw UnimplementedError();

  @override
  Future<ConnectionPage> getConnections(
    String accessToken, {
    int limit = 20,
    String? cursor,
  }) async =>
      const ConnectionPage(items: []);

  @override
  Future<void> removeConnection(String accessToken, String userId) async {}
}

class FakeNotificationsApi implements NotificationsApi {
  FakeNotificationsApi({List<AppNotification>? items, this.pageSize = 20})
      : items = [...?items];

  List<AppNotification> items;
  int pageSize;
  final List<String> calls = [];
  final List<String> markedRead = [];
  int markAllReadCalls = 0;
  Object? loadError;
  Object? markError;

  int get _unreadCount => items.where((item) => !item.isRead).length;

  @override
  Future<NotificationPage> getNotifications(
    String accessToken, {
    int limit = 20,
    String? cursor,
    List<String>? excludeTypes,
  }) async {
    calls.add('list:${cursor ?? 'start'}');
    if (loadError != null) throw loadError!;
    final filtered = excludeTypes == null || excludeTypes.isEmpty
        ? items
        : items.where((item) => !excludeTypes.contains(item.type)).toList();
    final offset = int.tryParse(cursor ?? '') ?? 0;
    final size = limit < pageSize ? limit : pageSize;
    final page = filtered.skip(offset).take(size).toList();
    final next = offset + page.length < filtered.length
        ? '${offset + page.length}'
        : null;
    return NotificationPage(
      items: page,
      nextCursor: next,
      unreadCount: filtered.where((item) => !item.isRead).length,
    );
  }

  @override
  Future<int> getUnreadCount(String accessToken) async {
    calls.add('unread');
    return items.where((item) => !item.isRead).length;
  }

  @override
  Future<AppNotification> markRead(
    String accessToken,
    String notificationId,
  ) async {
    calls.add('read:$notificationId');
    if (markError != null) throw markError!;
    markedRead.add(notificationId);
    final index = items.indexWhere((item) => item.id == notificationId);
    if (index == -1) {
      throw const AuthApiException(
        AuthError.notFound,
        code: 'NOTIFICATION_NOT_FOUND',
      );
    }
    final existing = items[index];
    final updated = existing.isRead
        ? existing
        : existing.copyWith(readAt: '2026-12-18T12:00:00.000Z');
    items[index] = updated;
    return updated;
  }

  @override
  Future<int> markAllRead(String accessToken) async {
    calls.add('read-all');
    if (markError != null) throw markError!;
    markAllReadCalls += 1;
    final unread = items.where((item) => !item.isRead).length;
    items = [
      for (final item in items)
        item.isRead
            ? item
            : item.copyWith(readAt: '2026-12-18T12:00:00.000Z'),
    ];
    return unread;
  }

  @override
  Future<PushDevice> registerDevice(
    String accessToken, {
    required String provider,
    required String endpoint,
  }) async {
    calls.add('register:$provider');
    return PushDevice(
      id: 'device-1',
      provider: provider,
      endpoint: endpoint,
      createdAt: '2026-12-18T10:00:00.000Z',
      lastSeenAt: '2026-12-18T10:00:00.000Z',
    );
  }

  @override
  Future<void> deleteDevice(String accessToken, String deviceId) async {
    calls.add('delete-device:$deviceId');
  }
}

class FakeRealtimeClient implements MessagingRealtimeClient {
  final StreamController<RealtimeEvent> _controller =
      StreamController<RealtimeEvent>.broadcast();
  bool _connected = false;
  int connectCalls = 0;

  @override
  Stream<RealtimeEvent> get events => _controller.stream;

  @override
  bool get isConnected => _connected;

  @override
  Future<void> connect(String accessToken) async {
    connectCalls += 1;
    _connected = true;
    if (!_controller.isClosed) {
      _controller.add(const RealtimeConnectionChanged(true));
    }
  }

  @override
  void disconnect() {
    if (_connected) {
      _connected = false;
      if (!_controller.isClosed) {
        _controller.add(const RealtimeConnectionChanged(false));
      }
    }
  }

  @override
  void send(String event, Map<String, dynamic> payload) {}

  @override
  Future<Map<String, dynamic>> sendWithAck(
    String event,
    Map<String, dynamic> payload, {
    Duration timeout = const Duration(seconds: 12),
  }) {
    return Future<Map<String, dynamic>>.error(const RealtimeSendException());
  }

  @override
  void dispose() {
    unawaited(_controller.close());
  }

  void emit(RealtimeEvent event) {
    if (!_controller.isClosed) {
      _controller.add(event);
    }
  }
}

NotificationActor _actor({
  String id = 'user-dawit',
  String username = 'dawit_kebede',
  String displayName = 'Dawit Kebede',
}) {
  return NotificationActor(
    id: id,
    username: username,
    displayName: displayName,
  );
}

AppNotification _notification({
  String id = 'notification-1',
  String type = 'exchange_requested',
  NotificationActor? actor,
  String? entityType = 'exchange',
  String? entityId = 'exchange-1',
  Map<String, dynamic> payload = const {},
  String? readAt,
  String createdAt = '2026-12-18T10:00:00.000Z',
}) {
  return AppNotification(
    id: id,
    type: type,
    actor: actor ?? _actor(),
    entityType: entityType,
    entityId: entityId,
    payload: payload,
    title: 'New notification',
    body: 'You have a new notification.',
    readAt: readAt,
    createdAt: createdAt,
  );
}

Widget _app({
  required FakeNotificationsApi api,
  required FakeRealtimeClient realtime,
  Locale? locale,
}) {
  return ProviderScope(
    overrides: [
      authApiProvider.overrideWithValue(TestAuthApi()),
      tokenStoreProvider.overrideWithValue(
        TestTokenStore(
          const AuthTokens(accessToken: 'access-1', refreshToken: 'refresh-1'),
        ),
      ),
      notificationsApiProvider.overrideWithValue(api),
      realtimeClientProvider.overrideWithValue(realtime),
      exchangeApiProvider.overrideWithValue(_EmptyExchangeApi()),
      storiesApiProvider.overrideWithValue(_EmptyStoriesApi()),
      profileApiProvider.overrideWithValue(_StaticProfileApi()),
      profileImagePickerProvider.overrideWithValue(_NoopImagePicker()),
      localeProvider.overrideWith((ref) => locale),
      themeModeProvider.overrideWith((ref) => ThemeMode.dark),
    ],
    child: const LemonLinkApp(),
  );
}

void _setPhoneViewport(WidgetTester tester) {
  tester.view.physicalSize = const Size(430, 950);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
}

Future<void> _openNotifications(WidgetTester tester) async {
  await tester.pump(const Duration(milliseconds: 1700));
  await tester.pumpAndSettle();
  await tester.tap(find.text('Profile'));
  await tester.pumpAndSettle();
  await tester.tap(find.text('Notifications'));
  await tester.pumpAndSettle();
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('Notifications', () {
    testWidgets('shows the unread badge, lists notifications, and navigates when tapped', (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final api = FakeNotificationsApi(
        items: [
          _notification(
            id: 'n1',
            type: 'exchange_requested',
            entityId: 'exchange-1',
          ),
          _notification(
            id: 'n2',
            type: 'message_received',
            entityType: 'conversation',
            entityId: 'conversation-1',
            payload: {'conversationId': 'conversation-1'},
            createdAt: '2026-12-18T09:00:00.000Z',
          ),
        ],
      );
      final realtime = FakeRealtimeClient();
      await tester.pumpWidget(_app(api: api, realtime: realtime));
      await tester.pump(const Duration(milliseconds: 1700));
      await tester.pumpAndSettle();

      await tester.tap(find.text('Profile'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Notifications'));
      await tester.pumpAndSettle();
      expect(find.text('Notifications'), findsOneWidget);
      expect(find.text('1 unread'), findsOneWidget);
      expect(
        find.text('Dawit Kebede sent you a Lemon Exchange request.'),
        findsOneWidget,
      );
      expect(realtime.connectCalls, 1);

      await tester.tap(
        find.text('Dawit Kebede sent you a Lemon Exchange request.'),
      );
      await tester.pumpAndSettle();
      expect(api.markedRead, ['n1']);
      expect(find.byType(LemonExchangeScreen), findsOneWidget);

      await tester.pageBack();
      await tester.pumpAndSettle();
      expect(find.text('0 unread'), findsOneWidget);
    });

    testWidgets('marks all notifications read', (tester) async {
      _setPhoneViewport(tester);
      final api = FakeNotificationsApi(
        items: [
          _notification(id: 'n1'),
          _notification(id: 'n2', createdAt: '2026-12-18T09:00:00.000Z'),
        ],
      );
      await tester.pumpWidget(
        _app(api: api, realtime: FakeRealtimeClient()),
      );
      await _openNotifications(tester);

      await tester.tap(find.text('Mark all read'));
      await tester.pumpAndSettle();
      expect(api.markAllReadCalls, 1);
      expect(find.text('0 unread'), findsOneWidget);
      expect(find.text('Mark all read'), findsNothing);
    });

    testWidgets('loads more notifications with cursor pagination', (tester) async {
      tester.view.physicalSize = const Size(430, 1400);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final api = FakeNotificationsApi(
        pageSize: 20,
        items: [
          for (var i = 0; i < 25; i += 1)
            _notification(
              id: 'n$i',
              type: 'exchange_requested',
              actor: _actor(
                id: 'user-$i',
                username: 'user_$i',
                displayName: 'Actor $i',
              ),
              entityType: 'conversation',
              entityId: 'conversation-$i',
              payload: {'conversationId': 'conversation-$i'},
              readAt: '2026-12-18T11:00:00.000Z',
            ),
        ],
      );
      await tester.pumpWidget(
        _app(api: api, realtime: FakeRealtimeClient()),
      );
      final listsBefore = api.calls.where((call) => call.startsWith('list:')).length;
      await _openNotifications(tester);
      final listsAfterOpen = api.calls.where((call) => call.startsWith('list:')).length;
      expect(listsAfterOpen, greaterThan(listsBefore));

      await tester.scrollUntilVisible(
        find.text('Load more'),
        400,
        scrollable: find.byType(Scrollable).last,
      );
      await tester.tap(find.text('Load more'));
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(
        find.text('Actor 24 sent you a Lemon Exchange request.'),
        400,
        scrollable: find.byType(Scrollable).last,
      );
      expect(find.text('Actor 24 sent you a Lemon Exchange request.'), findsOneWidget);
    });

    testWidgets('shows a retry state when loading fails', (tester) async {
      _setPhoneViewport(tester);
      final api = FakeNotificationsApi(items: [_notification(id: 'n1')]);
      api.loadError = const AuthApiException(AuthError.network);
      await tester.pumpWidget(
        _app(api: api, realtime: FakeRealtimeClient()),
      );
      await _openNotifications(tester);
      expect(find.text('Could not load notifications.'), findsOneWidget);

      api.loadError = null;
      await tester.tap(find.text('Try again'));
      await tester.pumpAndSettle();
      expect(
        find.text('Dawit Kebede sent you a Lemon Exchange request.'),
        findsOneWidget,
      );
    });

    testWidgets('adds live notifications from Socket.IO and ignores duplicates', (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final api = FakeNotificationsApi(items: [_notification(id: 'n1')]);
      final realtime = FakeRealtimeClient();
      await tester.pumpWidget(_app(api: api, realtime: realtime));
      await _openNotifications(tester);
      expect(find.text('1 unread'), findsOneWidget);

      final live = _notification(
        id: 'n-live',
        type: 'group_added',
        entityType: 'group',
        entityId: 'group-1',
        payload: {'groupId': 'group-1'},
      );
      realtime.emit(RealtimeNotificationNew(live));
      await tester.pumpAndSettle();
      realtime.emit(RealtimeNotificationNew(live));
      await tester.pumpAndSettle();

      expect(find.text('2 unread'), findsOneWidget);
      expect(
        find.text('Dawit Kebede added you to a group.'),
        findsOneWidget,
      );
    });

    testWidgets('shows Amharic notification text', (tester) async {
      _setPhoneViewport(tester);
      final api = FakeNotificationsApi(items: [_notification(id: 'n1')]);
      await tester.pumpWidget(
        _app(
          api: api,
          realtime: FakeRealtimeClient(),
          locale: const Locale('am'),
        ),
      );
      await tester.pump(const Duration(milliseconds: 1700));
      await tester.pumpAndSettle();
      await tester.tap(find.text('መገለጫ'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('ማሳወቂያዎች'));
      await tester.pumpAndSettle();
      expect(find.text('ማሳወቂያዎች'), findsOneWidget);
      expect(
        find.text('Dawit Kebede የሎሚ ልውውጥ ጥያቄ ልኮልዎታል።'),
        findsOneWidget,
      );
    });
  });

  group('Notification routing and copy', () {
    test('maps every notification type to the relevant screen', () {
      expect(
        notificationRoute(_notification(type: 'exchange_accepted')),
        '/exchange',
      );
      expect(
        notificationRoute(
          _notification(
            type: 'message_received',
            entityType: 'conversation',
            entityId: 'conv-1',
            payload: {'conversationId': 'conv-1'},
          ),
        ),
        '/chats/conv-1',
      );
      expect(
        notificationRoute(
          _notification(
            type: 'message_received',
            entityType: 'conversation',
            entityId: 'group-1',
            payload: {
              'conversationId': 'group-1',
              'conversationType': 'group',
            },
          ),
        ),
        '/groups/group-1',
      );
      expect(
        notificationRoute(
          _notification(
            type: 'group_added',
            entityType: 'group',
            entityId: 'group-1',
          ),
        ),
        '/groups/group-1',
      );
      expect(
        notificationRoute(
          _notification(type: 'missed_call', entityType: 'call', entityId: 'c1'),
        ),
        '/home',
      );
      expect(
        notificationRoute(
          _notification(type: 'post_created', entityType: 'post', entityId: 'p1'),
        ),
        '/posts/p1',
      );
      expect(
        notificationRoute(
          _notification(
            type: 'story_created',
            entityType: 'story',
            entityId: 's1',
            payload: {'storyId': 's1', 'authorId': 'author-1'},
          ),
        ),
        '/stories/author-1',
      );
      expect(
        notificationRoute(
          _notification(type: 'unknown_type', entityId: null),
        ),
        isNull,
      );
    });

    test('uses a fallback name when the actor is missing', () async {
      final l10n = await AppLocalizations.delegate.load(const Locale('en'));
      final message = notificationMessage(
        l10n,
        const AppNotification(
          id: 'n-missed',
          type: 'missed_call',
          actor: null,
          entityType: 'call',
          entityId: 'call-1',
          payload: {},
          title: 'Missed call',
          body: 'Missed call.',
          readAt: null,
          createdAt: '2026-12-18T10:00:00.000Z',
        ),
      );
      expect(message, 'Missed call from Someone.');
    });
  });
}
