import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:lemonlink/app.dart';
import 'package:lemonlink/core/localization/locale_provider.dart';
import 'package:lemonlink/core/router/app_router.dart';
import 'package:lemonlink/core/theme/theme_mode_provider.dart';
import 'package:lemonlink/features/auth/application/auth_api.dart';
import 'package:lemonlink/features/auth/application/auth_controller.dart';
import 'package:lemonlink/features/auth/application/auth_models.dart';
import 'package:lemonlink/features/auth/application/token_store.dart';
import 'package:lemonlink/features/exchange/application/exchange_api.dart';
import 'package:lemonlink/features/exchange/application/exchange_controller.dart';
import 'package:lemonlink/features/exchange/application/exchange_models.dart';
import 'package:lemonlink/features/messaging/application/messaging_api.dart';
import 'package:lemonlink/features/messaging/application/messaging_controller.dart';
import 'package:lemonlink/features/messaging/application/messaging_models.dart';
import 'package:lemonlink/features/messaging/application/messaging_realtime.dart';
import 'package:lemonlink/features/messaging/application/realtime_client.dart';
import 'package:lemonlink/features/profile/application/profile_api.dart';
import 'package:lemonlink/features/profile/application/profile_controller.dart';
import 'package:lemonlink/features/profile/application/profile_image_picker.dart';
import 'package:lemonlink/features/profile/application/profile_models.dart';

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

class FakeProfileApi implements ProfileApi {
  FakeProfileApi({this.connected = false});

  final bool connected;

  static const _me = MyProfile(
    id: 'user-selam',
    username: 'selam',
    displayName: 'Selam Tadesse',
    locale: 'en',
  );

  @override
  Future<MyProfile> getMyProfile(String accessToken) async => _me;

  @override
  Future<MyProfile> createMyProfile(
    String accessToken, {
    required String displayName,
    String? bio,
    String locale = 'en',
  }) async =>
      _me;

  @override
  Future<MyProfile> updateMyProfile(
    String accessToken, {
    String? displayName,
    String? bio,
    String? locale,
  }) async =>
      _me;

  @override
  Future<MyProfile> uploadAvatar(
    String accessToken,
    List<int> bytes,
    String filename,
  ) async =>
      _me;

  @override
  Future<PublicProfile> getPublicProfile(
    String accessToken,
    String username,
  ) async {
    return PublicProfile(
      id: 'user-dawit',
      username: username,
      displayName: 'Dawit Kebede',
      bio: 'Coffee and community.',
      isConnected: connected,
      canMessage: connected,
    );
  }
}

class FakeChatMessagingApi implements MessagingApi {
  final List<String> openedUserIds = [];

  Conversation _conversation(String id) => const Conversation(
        id: 'conv-1',
        otherUser: MessagingUser(
          id: 'user-dawit',
          username: 'dawit_kebede',
          displayName: 'Dawit Kebede',
        ),
        createdAt: '2026-12-17T10:00:00.000Z',
        updatedAt: '2026-12-17T10:00:00.000Z',
      );

  @override
  Future<ConversationPage> getConversations(
    String accessToken, {
    int limit = 20,
    String? cursor,
  }) async =>
      const ConversationPage(items: []);

  @override
  Future<Conversation> openDirectConversation(
    String accessToken,
    String userId,
  ) async {
    openedUserIds.add(userId);
    return _conversation('conv-1');
  }

  @override
  Future<Conversation> getConversation(
    String accessToken,
    String conversationId,
  ) async =>
      _conversation(conversationId);

  @override
  Future<MessagePage> getMessages(
    String accessToken,
    String conversationId, {
    int limit = 30,
    String? cursor,
  }) async =>
      const MessagePage(items: []);

  @override
  Future<ChatMessage> sendMessage(
    String accessToken,
    String conversationId, {
    required String body,
    String? clientEventId,
  }) =>
      throw UnimplementedError();

  @override
  Future<ReadReceipt> markRead(
    String accessToken,
    String conversationId, {
    String? lastReadMessageId,
  }) async =>
      ReadReceipt(
        conversationId: conversationId,
        readerId: 'user-selam',
        readAt: '2026-12-17T12:00:00.000Z',
        messageIds: const [],
      );

  @override
  Future<ChatMessage> deleteMessage(String accessToken, String messageId) =>
      throw UnimplementedError();
}

class FakeRealtimeClient implements MessagingRealtimeClient {
  bool _connected = false;

  @override
  Stream<RealtimeEvent> get events => const Stream.empty();

  @override
  bool get isConnected => _connected;

  @override
  Future<void> connect(String accessToken) async => _connected = true;

  @override
  void disconnect() => _connected = false;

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
  void dispose() => _connected = false;
}

class _NoopImagePicker implements ProfileImagePicker {
  @override
  Future<PickedProfileImage?> pickImage() async => null;
}

const _selam = ExchangeUser(
  id: 'user-selam',
  username: 'selam',
  displayName: 'Selam Tadesse',
);
const _dawit = ExchangeUser(
  id: 'user-dawit',
  username: 'dawit_kebede',
  displayName: 'Dawit Kebede',
);
const _mekdes = ExchangeUser(
  id: 'user-mekdes',
  username: 'mekdes_alemu',
  displayName: 'Mekdes Alemu',
);

LemonExchange _exchange({
  required String id,
  required ExchangeUser sender,
  required ExchangeUser recipient,
  ExchangeStatus status = ExchangeStatus.pending,
  String? message,
  String createdAt = '2026-12-17T10:00:00.000Z',
}) {
  final direction = sender.id == _selam.id
      ? ExchangeDirection.outgoing
      : ExchangeDirection.incoming;
  return LemonExchange(
    id: id,
    status: status,
    direction: direction,
    sender: sender,
    recipient: recipient,
    message: message,
    createdAt: createdAt,
    respondedAt:
        status == ExchangeStatus.pending ? null : '2026-12-17T11:00:00.000Z',
  );
}

class FakeExchangeApi implements ExchangeApi {
  FakeExchangeApi({
    List<LemonExchange>? incoming,
    List<LemonExchange>? outgoing,
    List<UserConnection>? connections,
    this.loadError,
    this.actionError,
  })  : incoming = [...?incoming],
        outgoing = [...?outgoing],
        connections = [...?connections];

  List<LemonExchange> incoming;
  List<LemonExchange> outgoing;
  List<UserConnection> connections;
  Object? loadError;
  Object? actionError;
  final List<String> calls = [];

  void _throwIfError() {
    if (actionError != null) {
      throw actionError!;
    }
  }

  LemonExchange _update(
    String id,
    ExchangeStatus status, {
    bool createConnection = false,
  }) {
    LemonExchange? findAndReplace(List<LemonExchange> list) {
      for (var i = 0; i < list.length; i++) {
        if (list[i].id == id) {
          final old = list[i];
          final updated = LemonExchange(
            id: old.id,
            status: status,
            direction: old.direction,
            sender: old.sender,
            recipient: old.recipient,
            message: old.message,
            createdAt: old.createdAt,
            respondedAt: '2026-12-17T11:00:00.000Z',
            conversationId: status == ExchangeStatus.accepted ? 'conv-1' : null,
          );
          list[i] = updated;
          return updated;
        }
      }
      return null;
    }

    final updated = findAndReplace(incoming) ?? findAndReplace(outgoing);
    if (updated == null) {
      throw StateError('Exchange $id not found in fake');
    }
    if (createConnection) {
      final other =
          updated.sender.id == _selam.id ? updated.recipient : updated.sender;
      if (!connections.any((c) => c.user.id == other.id)) {
        connections.add(
          UserConnection(
            id: 'connection-${other.id}',
            connectedAt: '2026-12-17T11:00:00.000Z',
            user: ConnectionUser(
              id: other.id,
              username: other.username,
              displayName: other.displayName,
              bio: 'Coffee and community.',
              avatarUrl: other.avatarUrl,
            ),
          ),
        );
      }
    }
    return updated;
  }

  @override
  Future<LemonExchange> sendLemon(
    String accessToken, {
    required String recipientId,
    String? message,
  }) async {
    calls.add('send:$recipientId:${message ?? ''}');
    _throwIfError();
    return _exchange(
      id: 'sent-1',
      sender: _selam,
      recipient: _dawit,
      message: message,
    );
  }

  @override
  Future<ExchangePage> getExchanges(
    String accessToken, {
    ExchangeDirection? direction,
    ExchangeStatus? status,
    int limit = 20,
    String? cursor,
  }) async {
    calls.add('list:${direction?.name ?? 'all'}');
    if (loadError != null) {
      throw loadError!;
    }
    final items = switch (direction) {
      ExchangeDirection.incoming => incoming,
      ExchangeDirection.outgoing => outgoing,
      null => [...incoming, ...outgoing],
    };
    return ExchangePage(items: items);
  }

  @override
  Future<LemonExchange> getExchange(String accessToken, String id) async {
    return [...incoming, ...outgoing].firstWhere((e) => e.id == id);
  }

  @override
  Future<LemonExchange> acceptExchange(String accessToken, String id) async {
    calls.add('accept:$id');
    _throwIfError();
    return _update(id, ExchangeStatus.accepted, createConnection: true);
  }

  @override
  Future<LemonExchange> declineExchange(String accessToken, String id) async {
    calls.add('decline:$id');
    _throwIfError();
    return _update(id, ExchangeStatus.declined);
  }

  @override
  Future<LemonExchange> cancelExchange(String accessToken, String id) async {
    calls.add('cancel:$id');
    _throwIfError();
    return _update(id, ExchangeStatus.cancelled);
  }

  @override
  Future<ConnectionPage> getConnections(
    String accessToken, {
    int limit = 20,
    String? cursor,
  }) async {
    calls.add('connections');
    if (loadError != null) {
      throw loadError!;
    }
    return ConnectionPage(items: connections);
  }

  @override
  Future<void> removeConnection(String accessToken, String userId) async {
    calls.add('remove:$userId');
    _throwIfError();
    connections.removeWhere((c) => c.user.id == userId);
  }
}

Widget _app({
  required FakeExchangeApi api,
  ThemeMode themeMode = ThemeMode.dark,
  Locale? locale,
  FakeProfileApi? profileApi,
  FakeChatMessagingApi? messagingApi,
}) {
  return ProviderScope(
    overrides: [
      authApiProvider.overrideWithValue(TestAuthApi()),
      tokenStoreProvider.overrideWithValue(
        TestTokenStore(
          const AuthTokens(accessToken: 'access-1', refreshToken: 'refresh-1'),
        ),
      ),
      exchangeApiProvider.overrideWithValue(api),
      messagingApiProvider.overrideWithValue(
        messagingApi ?? FakeChatMessagingApi(),
      ),
      realtimeClientProvider.overrideWithValue(FakeRealtimeClient()),
      profileApiProvider.overrideWithValue(profileApi ?? FakeProfileApi()),
      profileImagePickerProvider.overrideWithValue(_NoopImagePicker()),
      localeProvider.overrideWith((ref) => locale),
      themeModeProvider.overrideWith((ref) => themeMode),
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

Future<void> _openExchange(WidgetTester tester) async {
  await tester.pump(const Duration(milliseconds: 1700));
  await tester.pumpAndSettle();
  await tester.tap(find.byIcon(Icons.eco_rounded));
  await tester.pumpAndSettle();
}

Future<void> _flushSnackBar(WidgetTester tester) async {
  await tester.pump(const Duration(seconds: 5));
  await tester.pumpAndSettle();
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('Lemon Exchange screen', () {
    testWidgets('accepts a lemon and opens the private chat immediately', (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final api = FakeExchangeApi(
        incoming: [
          _exchange(
            id: 'ex-1',
            sender: _dawit,
            recipient: _selam,
            message: 'Sharing a lemon with you.',
          ),
        ],
      );
      final messagingApi = FakeChatMessagingApi();
      await tester.pumpWidget(_app(api: api, messagingApi: messagingApi));
      await _openExchange(tester);

      expect(find.text('Lemon Exchange'), findsOneWidget);
      expect(find.text('Dawit Kebede'), findsOneWidget);
      expect(find.text('@dawit_kebede'), findsOneWidget);
      expect(find.text('Sharing a lemon with you.'), findsOneWidget);
      expect(find.text('Pending'), findsOneWidget);
      expect(find.text('Accept'), findsOneWidget);
      expect(find.text('Decline'), findsOneWidget);

      await tester.tap(find.text('Accept'));
      await tester.pumpAndSettle();

      expect(api.calls, contains('accept:ex-1'));
      // The accepted exchange returns a conversation id and the chat opens.
      expect(find.text('Say hello'), findsOneWidget);
      expect(
        find.text('Send the first message to start the conversation.'),
        findsOneWidget,
      );
      expect(
          find.text('Lemon accepted. You are now connected.'), findsOneWidget);
      await _flushSnackBar(tester);

      await tester.pageBack();
      await tester.pumpAndSettle();
      expect(find.text('Accepted'), findsOneWidget);
      expect(find.text('Accept'), findsNothing);

      // The new connection appears in the Connections tab.
      await tester.tap(find.text('Connections'));
      await tester.pumpAndSettle();
      expect(find.text('Dawit Kebede'), findsOneWidget);
      expect(find.text('No connections yet.'), findsNothing);
    });

    testWidgets('declines an incoming lemon without connecting', (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final api = FakeExchangeApi(
        incoming: [_exchange(id: 'ex-1', sender: _dawit, recipient: _selam)],
      );
      await tester.pumpWidget(_app(api: api));
      await _openExchange(tester);

      await tester.tap(find.text('Decline'));
      await tester.pumpAndSettle();

      expect(api.calls, contains('decline:ex-1'));
      expect(api.connections, isEmpty);
      expect(find.text('Declined'), findsOneWidget);
      expect(find.text('Lemon declined.'), findsOneWidget);
      await _flushSnackBar(tester);

      await tester.tap(find.text('Connections'));
      await tester.pumpAndSettle();
      expect(find.text('No connections yet.'), findsOneWidget);
    });

    testWidgets('shows outgoing requests and cancels a pending one', (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final api = FakeExchangeApi(
        outgoing: [
          _exchange(
            id: 'ex-2',
            sender: _selam,
            recipient: _mekdes,
            message: 'Hi Mekdes!',
          ),
        ],
      );
      await tester.pumpWidget(_app(api: api));
      await _openExchange(tester);

      await tester.tap(find.text('Outgoing'));
      await tester.pumpAndSettle();

      expect(find.text('Mekdes Alemu'), findsOneWidget);
      expect(find.text('Hi Mekdes!'), findsOneWidget);
      expect(find.text('Pending'), findsOneWidget);

      await tester.tap(find.text('Cancel request'));
      await tester.pumpAndSettle();

      expect(api.calls, contains('cancel:ex-2'));
      expect(find.text('Cancelled'), findsOneWidget);
      expect(find.text('Request cancelled.'), findsOneWidget);
      expect(find.text('Cancel request'), findsNothing);
      await _flushSnackBar(tester);
    });

    testWidgets('shows empty states for each tab', (tester) async {
      _setPhoneViewport(tester);
      final api = FakeExchangeApi();
      await tester.pumpWidget(_app(api: api));
      await _openExchange(tester);

      expect(find.text('No incoming lemons.'), findsOneWidget);

      await tester.tap(find.text('Outgoing'));
      await tester.pumpAndSettle();
      expect(find.text('No sent lemons.'), findsOneWidget);
      expect(find.text('Find people'), findsOneWidget);

      await tester.tap(find.text('Connections'));
      await tester.pumpAndSettle();
      expect(find.text('No connections yet.'), findsOneWidget);
      expect(
        find.text('Send a lemon. A connection starts only when they accept.'),
        findsOneWidget,
      );
    });

    testWidgets('shows an error state and retries loading', (tester) async {
      _setPhoneViewport(tester);
      final api = FakeExchangeApi(
        loadError: const AuthApiException(AuthError.network),
      );
      await tester.pumpWidget(_app(api: api));
      await _openExchange(tester);

      expect(find.text('Could not load your exchanges.'), findsOneWidget);
      expect(
        find.text(
            'Could not reach the server. Check your connection and try again.'),
        findsOneWidget,
      );

      api.loadError = null;
      api.incoming = [
        _exchange(id: 'ex-1', sender: _dawit, recipient: _selam),
      ];
      await tester.tap(find.text('Try again'));
      await tester.pumpAndSettle();

      expect(find.text('Dawit Kebede'), findsOneWidget);
    });

    testWidgets('shows a localized error when an action fails', (tester) async {
      _setPhoneViewport(tester);
      final api = FakeExchangeApi(
        incoming: [_exchange(id: 'ex-1', sender: _dawit, recipient: _selam)],
        actionError: const AuthApiException(
          AuthError.unknown,
          code: 'EXCHANGE_BLOCKED',
        ),
      );
      await tester.pumpWidget(_app(api: api));
      await _openExchange(tester);

      await tester.tap(find.text('Accept'));
      await tester.pumpAndSettle();

      expect(
        find.text('A lemon cannot be sent between blocked users.'),
        findsOneWidget,
      );
      expect(find.text('Pending'), findsOneWidget);
      await _flushSnackBar(tester);
    });

    testWidgets('shows connection list, opens profile, and removes connection',
        (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final api = FakeExchangeApi(
        connections: const [
          UserConnection(
            id: 'connection-1',
            connectedAt: '2026-12-17T11:00:00.000Z',
            user: ConnectionUser(
              id: 'user-dawit',
              username: 'dawit_kebede',
              displayName: 'Dawit Kebede',
              bio: 'Coffee and community.',
            ),
          ),
        ],
      );
      await tester.pumpWidget(_app(api: api));
      await _openExchange(tester);

      await tester.tap(find.text('Connections'));
      await tester.pumpAndSettle();
      expect(find.text('Dawit Kebede'), findsOneWidget);

      // The connection card has a direct chat action.
      expect(find.byTooltip('Open chat'), findsOneWidget);

      // Tapping the card opens the public profile.
      await tester.tap(find.text('Dawit Kebede'));
      await tester.pumpAndSettle();
      expect(find.text('@dawit_kebede'), findsOneWidget);
      expect(find.text('Coffee and community.'), findsOneWidget);
      expect(find.text('Send a Lemon'), findsOneWidget);
      expect(find.text('Send Message'), findsNothing);

      await tester.pageBack();
      await tester.pumpAndSettle();
      await tester.tap(find.text('Connections'));
      await tester.pumpAndSettle();

      // Opening the chat from the connections list calls the real API path.
      await tester.tap(find.byTooltip('Open chat'));
      await tester.pumpAndSettle();
      expect(find.text('Say hello'), findsOneWidget);
      await tester.pageBack();
      await tester.pumpAndSettle();
      await tester.tap(find.text('Connections'));
      await tester.pumpAndSettle();

      // Removing asks for confirmation first.
      await tester.tap(find.byIcon(Icons.person_remove_outlined));
      await tester.pumpAndSettle();
      expect(find.text('Remove connection?'), findsOneWidget);
      await tester.tap(find.text('Remove'));
      await tester.pumpAndSettle();

      expect(api.calls, contains('remove:user-dawit'));
      expect(find.text('No connections yet.'), findsOneWidget);
      expect(find.text('Connection removed.'), findsOneWidget);
      await _flushSnackBar(tester);
    });

    testWidgets('shows Amharic labels when the locale is Amharic', (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final api = FakeExchangeApi(
        incoming: [_exchange(id: 'ex-1', sender: _dawit, recipient: _selam)],
      );
      await tester.pumpWidget(
        _app(api: api, locale: const Locale('am')),
      );
      await tester.pump(const Duration(milliseconds: 1700));
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(Icons.eco_rounded));
      await tester.pumpAndSettle();

      expect(find.text('የሎሚ ልውውጥ'), findsOneWidget);
      expect(find.text('የገቡ'), findsOneWidget);
      expect(find.text('ቀበል'), findsOneWidget);
      expect(find.text('አትቀበል'), findsOneWidget);
    });
  });

  group('Send a Lemon from a public profile', () {
    testWidgets('opens the sheet, sends a greeting, and shows success', (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final api = FakeExchangeApi();
      final container = ProviderContainer(
        overrides: [
          authApiProvider.overrideWithValue(TestAuthApi()),
          tokenStoreProvider.overrideWithValue(
            TestTokenStore(
              const AuthTokens(
                accessToken: 'access-1',
                refreshToken: 'refresh-1',
              ),
            ),
          ),
          exchangeApiProvider.overrideWithValue(api),
          profileApiProvider.overrideWithValue(FakeProfileApi()),
          profileImagePickerProvider.overrideWithValue(_NoopImagePicker()),
          localeProvider.overrideWith((ref) => null),
          themeModeProvider.overrideWith((ref) => ThemeMode.dark),
        ],
      );
      addTearDown(container.dispose);
      final GoRouter router = container.read(appRouterProvider);

      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: container,
          child: const LemonLinkApp(),
        ),
      );
      await tester.pump(const Duration(milliseconds: 1700));
      await tester.pumpAndSettle();
      router.go('/profile/dawit_kebede');
      await tester.pumpAndSettle();

      expect(find.text('Dawit Kebede'), findsOneWidget);
      await tester.tap(find.text('Send a Lemon'));
      await tester.pumpAndSettle();

      expect(find.text('Send a lemon to Dawit Kebede'), findsOneWidget);
      await tester.enterText(find.byType(TextFormField), 'Hello Dawit!');
      await tester.tap(find.text('Send lemon'));
      await tester.pumpAndSettle();

      expect(api.calls, contains('send:user-dawit:Hello Dawit!'));
      expect(find.text('Send a lemon to Dawit Kebede'), findsNothing);
      expect(
        find.text('Lemon sent. A connection starts only when they accept.'),
        findsOneWidget,
      );
      await _flushSnackBar(tester);
    });

    testWidgets('shows Send Message for a connected user and opens their chat',
        (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final messagingApi = FakeChatMessagingApi();
      final container = ProviderContainer(
        overrides: [
          authApiProvider.overrideWithValue(TestAuthApi()),
          tokenStoreProvider.overrideWithValue(
            TestTokenStore(
              const AuthTokens(
                accessToken: 'access-1',
                refreshToken: 'refresh-1',
              ),
            ),
          ),
          exchangeApiProvider.overrideWithValue(FakeExchangeApi()),
          messagingApiProvider.overrideWithValue(messagingApi),
          realtimeClientProvider.overrideWithValue(FakeRealtimeClient()),
          profileApiProvider.overrideWithValue(FakeProfileApi(connected: true)),
          profileImagePickerProvider.overrideWithValue(_NoopImagePicker()),
          localeProvider.overrideWith((ref) => null),
          themeModeProvider.overrideWith((ref) => ThemeMode.dark),
        ],
      );
      addTearDown(container.dispose);
      final GoRouter router = container.read(appRouterProvider);

      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: container,
          child: const LemonLinkApp(),
        ),
      );
      await tester.pump(const Duration(milliseconds: 1700));
      await tester.pumpAndSettle();
      router.go('/profile/dawit_kebede');
      await tester.pumpAndSettle();

      expect(find.text('Dawit Kebede'), findsOneWidget);
      expect(find.text('Send Message'), findsOneWidget);
      expect(find.text('Send a Lemon'), findsNothing);

      await tester.tap(find.text('Send Message'));
      await tester.pumpAndSettle();
      expect(messagingApi.openedUserIds, contains('user-dawit'));
      expect(find.text('Say hello'), findsOneWidget);
      await tester.pageBack();
      await tester.pumpAndSettle();
      expect(find.text('Dawit Kebede'), findsOneWidget);
    });

    testWidgets('keeps the sheet open and shows the error when sending fails', (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final api = FakeExchangeApi(
        actionError: const AuthApiException(
          AuthError.unknown,
          code: 'EXCHANGE_ALREADY_PENDING',
        ),
      );
      final container = ProviderContainer(
        overrides: [
          authApiProvider.overrideWithValue(TestAuthApi()),
          tokenStoreProvider.overrideWithValue(
            TestTokenStore(
              const AuthTokens(
                accessToken: 'access-1',
                refreshToken: 'refresh-1',
              ),
            ),
          ),
          exchangeApiProvider.overrideWithValue(api),
          profileApiProvider.overrideWithValue(FakeProfileApi()),
          profileImagePickerProvider.overrideWithValue(_NoopImagePicker()),
          localeProvider.overrideWith((ref) => null),
          themeModeProvider.overrideWith((ref) => ThemeMode.dark),
        ],
      );
      addTearDown(container.dispose);
      final GoRouter router = container.read(appRouterProvider);

      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: container,
          child: const LemonLinkApp(),
        ),
      );
      await tester.pump(const Duration(milliseconds: 1700));
      await tester.pumpAndSettle();
      router.go('/profile/dawit_kebede');
      await tester.pumpAndSettle();

      await tester.tap(find.text('Send a Lemon'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Send lemon'));
      await tester.pumpAndSettle();

      expect(find.text('Send a lemon to Dawit Kebede'), findsOneWidget);
      expect(
        find.text('A lemon request is already waiting between you two.'),
        findsOneWidget,
      );
    });
  });

  group('Protected exchange route', () {
    testWidgets('signed-out users are redirected from /exchange to login', (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final container = ProviderContainer(
        overrides: [
          authApiProvider.overrideWithValue(TestAuthApi()),
          tokenStoreProvider.overrideWithValue(TestTokenStore()),
          exchangeApiProvider.overrideWithValue(FakeExchangeApi()),
          profileApiProvider.overrideWithValue(FakeProfileApi()),
          profileImagePickerProvider.overrideWithValue(_NoopImagePicker()),
          localeProvider.overrideWith((ref) => null),
          themeModeProvider.overrideWith((ref) => ThemeMode.dark),
        ],
      );
      addTearDown(container.dispose);
      final GoRouter router = container.read(appRouterProvider);
      router.go('/exchange');

      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: container,
          child: const LemonLinkApp(),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('Welcome back'), findsOneWidget);
    });
  });
}
