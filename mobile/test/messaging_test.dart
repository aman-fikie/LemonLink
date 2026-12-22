import 'dart:async';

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
import 'package:lemonlink/features/messaging/application/calls_api.dart';
import 'package:lemonlink/features/messaging/application/calls_controller.dart';
import 'package:lemonlink/features/messaging/application/calls_models.dart';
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
    return const PublicProfile(
      id: 'user-dawit',
      username: 'dawit_kebede',
      displayName: 'Dawit Kebede',
    );
  }
}

class _NoopImagePicker implements ProfileImagePicker {
  @override
  Future<PickedProfileImage?> pickImage() async => null;
}

class FakeExchangeApi implements ExchangeApi {
  FakeExchangeApi({List<UserConnection>? connections})
      : connections = [...?connections];

  List<UserConnection> connections;
  Object? loadError;

  @override
  Future<ConnectionPage> getConnections(
    String accessToken, {
    int limit = 20,
    String? cursor,
  }) async {
    if (loadError != null) {
      throw loadError!;
    }
    return ConnectionPage(items: connections);
  }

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
  Future<LemonExchange> getExchange(String accessToken, String id) =>
      throw UnimplementedError();

  @override
  Future<LemonExchange> sendLemon(
    String accessToken, {
    required String recipientId,
    String? message,
  }) =>
      throw UnimplementedError();

  @override
  Future<LemonExchange> acceptExchange(String accessToken, String id) =>
      throw UnimplementedError();

  @override
  Future<LemonExchange> declineExchange(String accessToken, String id) =>
      throw UnimplementedError();

  @override
  Future<LemonExchange> cancelExchange(String accessToken, String id) =>
      throw UnimplementedError();

  @override
  Future<void> removeConnection(String accessToken, String userId) async {}
}

class FakeMessagingApi implements MessagingApi {
  FakeMessagingApi({
    List<Conversation>? conversations,
    List<ChatMessage>? messages,
    List<ChatMessage>? olderMessages,
    this.loadError,
    this.chatLoadError,
    this.sendError,
    this.deleteError,
    this.openError,
  })  : conversations = [...?conversations],
        messages = [...?messages],
        olderMessages = [...?olderMessages];

  List<Conversation> conversations;
  List<ChatMessage> messages;
  List<ChatMessage> olderMessages;
  Object? loadError;
  Object? chatLoadError;
  Object? sendError;
  Object? deleteError;
  Object? openError;
  int markReadCalls = 0;
  final List<String?> sentClientEventIds = [];
  int _sentCounter = 0;
  final List<String> calls = [];

  @override
  Future<ConversationPage> getConversations(
    String accessToken, {
    int limit = 20,
    String? cursor,
  }) async {
    calls.add('conversations');
    if (loadError != null) {
      throw loadError!;
    }
    return ConversationPage(items: [...conversations]);
  }

  @override
  Future<Conversation> openDirectConversation(
    String accessToken,
    String userId,
  ) async {
    calls.add('open:$userId');
    if (openError != null) {
      throw openError!;
    }
    final existing = conversations.where((c) => c.otherUser.id == userId);
    if (existing.isNotEmpty) {
      return existing.first;
    }
    return const Conversation(
      id: 'conv-new',
      otherUser: MessagingUser(
        id: 'user-dawit',
        username: 'dawit_kebede',
        displayName: 'Dawit Kebede',
      ),
      createdAt: '2026-12-17T10:00:00.000Z',
      updatedAt: '2026-12-17T10:00:00.000Z',
    );
  }

  @override
  Future<Conversation> getConversation(
    String accessToken,
    String conversationId,
  ) async {
    calls.add('conversation:$conversationId');
    if (chatLoadError != null) {
      throw chatLoadError!;
    }
    if (loadError != null) {
      throw loadError!;
    }
    return conversations.firstWhere(
      (c) => c.id == conversationId,
      orElse: () => _conversation(),
    );
  }

  @override
  Future<MessagePage> getMessages(
    String accessToken,
    String conversationId, {
    int limit = 30,
    String? cursor,
  }) async {
    calls.add(cursor == null ? 'messages' : 'older');
    if (chatLoadError != null) {
      throw chatLoadError!;
    }
    if (loadError != null) {
      throw loadError!;
    }
    if (cursor == null) {
      return MessagePage(
        items: [...messages],
        nextCursor: olderMessages.isEmpty ? null : 'older-cursor',
      );
    }
    return MessagePage(items: [...olderMessages]);
  }

  @override
  Future<ChatMessage> sendMessage(
    String accessToken,
    String conversationId, {
    required String body,
    String? clientEventId,
  }) async {
    calls.add('send:$body');
    sentClientEventIds.add(clientEventId);
    if (sendError != null) {
      throw sendError!;
    }
    _sentCounter += 1;
    final message = ChatMessage(
      id: 'sent-$_sentCounter',
      conversationId: conversationId,
      sender: _selamSender,
      body: body,
      createdAt: '2026-12-17T12:00:0$_sentCounter.000Z',
      status: MessageDeliveryStatus.sent,
      clientEventId: clientEventId,
    );
    messages.insert(0, message);
    return message;
  }

  @override
  Future<ReadReceipt> markRead(
    String accessToken,
    String conversationId, {
    String? lastReadMessageId,
  }) async {
    calls.add('read');
    markReadCalls += 1;
    final ids = messages
        .where(
          (m) =>
              m.sender.id != _selamSender.id &&
              !m.deleted &&
              m.status != MessageDeliveryStatus.read,
        )
        .map((m) => m.id)
        .toList();
    return ReadReceipt(
      conversationId: conversationId,
      readerId: _selamSender.id,
      readAt: '2026-12-17T12:30:00.000Z',
      messageIds: ids,
    );
  }

  @override
  Future<ChatMessage> deleteMessage(
      String accessToken, String messageId) async {
    calls.add('delete:$messageId');
    if (deleteError != null) {
      throw deleteError!;
    }
    final existing = messages.firstWhere(
      (m) => m.id == messageId,
      orElse: () => _message(id: messageId, sender: _selamSender, body: ''),
    );
    return existing.asDeleted(at: '2026-12-17T12:40:00.000Z');
  }
}

class FakeRealtimeClient implements MessagingRealtimeClient {
  final StreamController<RealtimeEvent> _controller =
      StreamController<RealtimeEvent>.broadcast();
  bool _connected = false;
  int connectCalls = 0;
  Future<Map<String, dynamic>> Function(
    String event,
    Map<String, dynamic> payload,
  )? onAck;
  final List<String> ackEvents = [];
  final List<Map<String, dynamic>> ackPayloads = [];

  @override
  Stream<RealtimeEvent> get events => _controller.stream;

  @override
  bool get isConnected => _connected;

  @override
  Future<void> connect(String accessToken) async {
    connectCalls += 1;
    _connected = true;
    emit(const RealtimeConnectionChanged(true));
  }

  @override
  void disconnect() {
    if (_connected) {
      _connected = false;
      emit(const RealtimeConnectionChanged(false));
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
    ackEvents.add(event);
    ackPayloads.add(payload);
    final handler = onAck;
    if (handler != null) {
      return handler(event, payload);
    }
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

  void setConnected(bool value) {
    _connected = value;
  }
}

const _selamSender = MessageSender(
  id: 'user-selam',
  username: 'selam',
  displayName: 'Selam Tadesse',
);

const _dawitSender = MessageSender(
  id: 'user-dawit',
  username: 'dawit_kebede',
  displayName: 'Dawit Kebede',
);

Conversation _conversation({
  String id = 'conv-1',
  bool online = true,
  String? lastBody = 'See you at 5.',
  int unreadCount = 1,
  String? lastSenderId = 'user-dawit',
}) {
  return Conversation(
    id: id,
    otherUser: MessagingUser(
      id: 'user-dawit',
      username: 'dawit_kebede',
      displayName: 'Dawit Kebede',
      online: online,
    ),
    lastMessage: lastBody == null
        ? null
        : ConversationLastMessage(
            id: 'last-1',
            body: lastBody,
            senderId: lastSenderId ?? 'user-dawit',
            createdAt: '2026-12-17T10:00:00.000Z',
          ),
    unreadCount: unreadCount,
    createdAt: '2026-12-17T09:00:00.000Z',
    updatedAt: '2026-12-17T10:00:00.000Z',
  );
}

ChatMessage _message({
  required String id,
  required MessageSender sender,
  String? body,
  bool deleted = false,
  MessageDeliveryStatus status = MessageDeliveryStatus.sent,
  String createdAt = '2026-12-17T10:00:00.000Z',
}) {
  return ChatMessage(
    id: id,
    conversationId: 'conv-1',
    sender: sender,
    body: deleted ? null : body,
    deleted: deleted,
    createdAt: createdAt,
    deliveredAt: status == MessageDeliveryStatus.sent
        ? null
        : '2026-12-17T10:01:00.000Z',
    readAt: status == MessageDeliveryStatus.read
        ? '2026-12-17T10:02:00.000Z'
        : null,
    status: status,
  );
}

class FakeCallsApi implements CallsApi {
  final List<String> declinedIds = [];

  CallInfo _call(String callId, {String status = 'ringing'}) => CallInfo(
        id: callId,
        callerId: 'user-dawit',
        calleeId: 'user-selam',
        type: 'video',
        status: status,
        startedAt: '2026-12-17T12:00:00.000Z',
      );

  @override
  Future<CallInfo> getCall(String accessToken, String callId) async =>
      _call(callId);

  @override
  Future<CallInfo> declineCall(String accessToken, String callId) async {
    declinedIds.add(callId);
    return _call(callId, status: 'declined');
  }

  @override
  Future<CallInfo> acceptCall(String accessToken, String callId) =>
      throw UnimplementedError();

  @override
  Future<CallInfo> cancelCall(String accessToken, String callId) =>
      throw UnimplementedError();

  @override
  Future<CallInfo> createCall(
    String accessToken, {
    required String calleeId,
    required String type,
  }) =>
      throw UnimplementedError();

  @override
  Future<CallInfo> endCall(
    String accessToken,
    String callId, {
    String reason = 'ended',
  }) =>
      throw UnimplementedError();

  @override
  Future<CallInfo> failCall(String accessToken, String callId) =>
      throw UnimplementedError();

  @override
  Future<TurnCredentials> getTurnCredentials(String accessToken) =>
      throw UnimplementedError();
}

Widget _app({
  required FakeMessagingApi api,
  required FakeRealtimeClient realtime,
  FakeExchangeApi? exchangeApi,
  CallsApi? callsApi,
  ThemeMode themeMode = ThemeMode.dark,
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
      messagingApiProvider.overrideWithValue(api),
      realtimeClientProvider.overrideWithValue(realtime),
      callsApiProvider.overrideWithValue(callsApi ?? FakeCallsApi()),
      exchangeApiProvider.overrideWithValue(exchangeApi ?? FakeExchangeApi()),
      profileApiProvider.overrideWithValue(FakeProfileApi()),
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

Future<void> _openMessagesTab(WidgetTester tester) async {
  await tester.pump(const Duration(milliseconds: 1700));
  await tester.pumpAndSettle();
  await tester.tap(find.byIcon(Icons.chat_bubble_outline_rounded));
  await tester.pumpAndSettle();
}

Future<void> _openChat(WidgetTester tester) async {
  await _openMessagesTab(tester);
  await tester.tap(find.text('Dawit Kebede'));
  await tester.pumpAndSettle();
}

Future<void> _flushSnackBar(WidgetTester tester) async {
  await tester.pump(const Duration(seconds: 5));
  await tester.pumpAndSettle();
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('Conversation list', () {
    testWidgets(
        'shows conversations with last message, unread count, and online dot', (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final api = FakeMessagingApi(conversations: [_conversation()]);
      final realtime = FakeRealtimeClient();
      await tester.pumpWidget(_app(api: api, realtime: realtime));
      await _openMessagesTab(tester);

      expect(find.text('Dawit Kebede'), findsOneWidget);
      expect(find.text('See you at 5.'), findsOneWidget);
      expect(find.text('1'), findsOneWidget);
      expect(realtime.connectCalls, 1);
      expect(find.text('Online'), findsNothing);
    });

    testWidgets('shows the empty state and opens a new chat with a connection',
        (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final api = FakeMessagingApi();
      final realtime = FakeRealtimeClient();
      final exchangeApi = FakeExchangeApi(
        connections: [
          const UserConnection(
            id: 'connection-1',
            connectedAt: '2026-12-17T09:00:00.000Z',
            user: ConnectionUser(
              id: 'user-dawit',
              username: 'dawit_kebede',
              displayName: 'Dawit Kebede',
            ),
          ),
        ],
      );
      await tester.pumpWidget(
        _app(api: api, realtime: realtime, exchangeApi: exchangeApi),
      );
      await _openMessagesTab(tester);

      expect(find.text('No conversations yet'), findsOneWidget);
      expect(
        find.text('Start a private chat with one of your connections.'),
        findsOneWidget,
      );

      await tester.tap(find.widgetWithText(TextButton, 'New message'));
      await tester.pumpAndSettle();
      expect(find.text('Dawit Kebede'), findsOneWidget);
      expect(find.text('@dawit_kebede'), findsOneWidget);

      await tester.tap(find.text('Dawit Kebede'));
      await tester.pumpAndSettle();
      expect(api.calls, contains('open:user-dawit'));
      // Chat screen opened (empty history).
      expect(find.text('Say hello'), findsOneWidget);
      expect(find.text('Send the first message to start the conversation.'),
          findsOneWidget);
    });

    testWidgets('shows an error state with retry', (tester) async {
      _setPhoneViewport(tester);
      final api = FakeMessagingApi(
        conversations: [_conversation()],
        loadError: const AuthApiException(AuthError.network),
      );
      final realtime = FakeRealtimeClient();
      await tester.pumpWidget(_app(api: api, realtime: realtime));
      await _openMessagesTab(tester);

      expect(find.text('Could not load conversations'), findsOneWidget);
      expect(
        find.text(
            'Could not reach the server. Check your connection and try again.'),
        findsOneWidget,
      );

      api.loadError = null;
      await tester.tap(find.text('Try again'));
      await tester.pumpAndSettle();
      expect(find.text('Dawit Kebede'), findsOneWidget);
    });

    testWidgets('shows the reconnecting banner when the socket is down', (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final api = FakeMessagingApi(conversations: [_conversation()]);
      final realtime = FakeRealtimeClient();
      await tester.pumpWidget(_app(api: api, realtime: realtime));
      await _openMessagesTab(tester);

      realtime.emit(const RealtimeConnectionChanged(false));
      await tester.pumpAndSettle();
      expect(find.text('Connection lost. Reconnecting...'), findsOneWidget);

      realtime.emit(const RealtimeConnectionChanged(true));
      await tester.pumpAndSettle();
      expect(find.text('Connection lost. Reconnecting...'), findsNothing);
    });

    testWidgets('updates presence and silently reloads on conversation events',
        (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final api = FakeMessagingApi(
        conversations: [_conversation(online: false)],
      );
      final realtime = FakeRealtimeClient();
      await tester.pumpWidget(_app(api: api, realtime: realtime));
      await _openMessagesTab(tester);
      final callsBefore = api.calls.length;

      realtime.emit(
        const RealtimePresenceUpdate(userId: 'user-dawit', online: true),
      );
      realtime.emit(const RealtimeConversationUpdated('conv-1'));
      await tester.pumpAndSettle();

      expect(api.calls.length, greaterThan(callsBefore));
      // The presence dot is rendered again (tile still has the name).
      expect(find.text('Dawit Kebede'), findsOneWidget);
    });
  });

  group('Chat screen', () {
    List<ChatMessage> history() => [
          _message(
            id: 'm-new',
            sender: _dawitSender,
            body: 'Selam! Are you coming?',
            createdAt: '2026-12-17T10:05:00.000Z',
          ),
          _message(
            id: 'm-mine',
            sender: _selamSender,
            body: 'Selam Dawit!',
            status: MessageDeliveryStatus.sent,
            createdAt: '2026-12-17T10:00:00.000Z',
          ),
        ];

    testWidgets(
        'shows history, marks incoming messages read, and shows sent indicator',
        (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final api = FakeMessagingApi(
        conversations: [_conversation()],
        messages: history(),
      );
      final realtime = FakeRealtimeClient();
      await tester.pumpWidget(_app(api: api, realtime: realtime));
      await _openChat(tester);

      expect(find.text('Selam! Are you coming?'), findsOneWidget);
      expect(find.text('Selam Dawit!'), findsOneWidget);
      expect(find.text('Online'), findsOneWidget);
      expect(find.byTooltip('Sent'), findsOneWidget);
      expect(api.markReadCalls, greaterThanOrEqualTo(1));
    });

    testWidgets('sends a message and clears the input', (tester) async {
      _setPhoneViewport(tester);
      final api = FakeMessagingApi(
        conversations: [_conversation()],
        messages: history(),
      );
      final realtime = FakeRealtimeClient();
      await tester.pumpWidget(_app(api: api, realtime: realtime));
      await _openChat(tester);

      await tester.enterText(find.byType(TextFormField), 'Hello from Addis');
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip('Send'));
      await tester.pumpAndSettle();

      expect(api.calls, contains('send:Hello from Addis'));
      expect(find.text('Hello from Addis'), findsOneWidget);
      expect(find.text('Type a message...'), findsOneWidget);
    });

    testWidgets('shows an error and keeps the text when sending fails', (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final api = FakeMessagingApi(
        conversations: [_conversation()],
        messages: history(),
        sendError: const AuthApiException(AuthError.network),
      );
      final realtime = FakeRealtimeClient();
      await tester.pumpWidget(_app(api: api, realtime: realtime));
      await _openChat(tester);

      await tester.enterText(find.byType(TextFormField), 'Will fail');
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip('Send'));
      await tester.pumpAndSettle();

      expect(
        find.text(
            'Could not reach the server. Check your connection and try again.'),
        findsOneWidget,
      );
      expect(find.text('Will fail'), findsOneWidget);
      expect(find.byTooltip('Not sent. Tap to retry.'), findsOneWidget);
      await _flushSnackBar(tester);
    });

    testWidgets('retries a failed message with the same clientEventId', (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final api = FakeMessagingApi(
        conversations: [_conversation()],
        messages: history(),
        sendError: const AuthApiException(AuthError.network),
      );
      final realtime = FakeRealtimeClient();
      await tester.pumpWidget(_app(api: api, realtime: realtime));
      await _openChat(tester);

      await tester.enterText(find.byType(TextFormField), 'Will retry');
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip('Send'));
      await tester.pumpAndSettle();
      expect(find.byTooltip('Not sent. Tap to retry.'), findsOneWidget);
      expect(find.text('Type a message...'), findsOneWidget);

      api.sendError = null;
      await tester.tap(find.text('Try again'));
      await tester.pumpAndSettle();

      expect(
        api.calls.where((call) => call == 'send:Will retry').length,
        2,
      );
      expect(api.sentClientEventIds.length, 2);
      expect(
        api.sentClientEventIds[0],
        isNotEmpty,
      );
      expect(api.sentClientEventIds[0], api.sentClientEventIds[1]);
      expect(find.byTooltip('Not sent. Tap to retry.'), findsNothing);
      expect(find.text('Will retry'), findsOneWidget);
      expect(find.byTooltip('Sent'), findsWidgets);
    });

    testWidgets('sends over Socket.IO and uses the ack without REST fallback', (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final api = FakeMessagingApi(
        conversations: [_conversation()],
        messages: history(),
      );
      final realtime = FakeRealtimeClient()
        ..onAck = (event, payload) async {
          return <String, dynamic>{
            'ok': true,
            'data': {
              'id': 'socket-message-1',
              'conversationId': 'conv-1',
              'sender': {
                'id': 'user-selam',
                'username': 'selam',
                'displayName': 'Selam Tadesse',
              },
              'type': 'text',
              'body': payload['body'],
              'deleted': false,
              'createdAt': '2026-12-17T12:00:00.000Z',
              'status': 'delivered',
              'clientEventId': payload['clientEventId'],
            },
          };
        };
      await tester.pumpWidget(_app(api: api, realtime: realtime));
      await _openChat(tester);

      await tester.enterText(find.byType(TextFormField), 'Socket hello');
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip('Send'));
      await tester.pumpAndSettle();

      expect(realtime.ackEvents, contains('message:send'));
      final payload = realtime.ackPayloads.last;
      expect(payload['conversationId'], 'conv-1');
      expect(payload['body'], 'Socket hello');
      expect(payload['clientEventId'], isNotEmpty);
      expect(
        api.calls.where((call) => call.startsWith('send:')),
        isEmpty,
      );
      expect(find.text('Socket hello'), findsOneWidget);
      expect(find.byTooltip('Delivered'), findsWidgets);
    });

    testWidgets('updates delivery and read indicators from realtime events', (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final api = FakeMessagingApi(
        conversations: [_conversation()],
        messages: history(),
      );
      final realtime = FakeRealtimeClient();
      await tester.pumpWidget(_app(api: api, realtime: realtime));
      await _openChat(tester);
      expect(find.byTooltip('Sent'), findsOneWidget);

      realtime.emit(
        const RealtimeMessageDelivered(
          conversationId: 'conv-1',
          messageIds: ['m-mine'],
          deliveredAt: '2026-12-17T10:10:00.000Z',
        ),
      );
      await tester.pumpAndSettle();
      expect(find.byTooltip('Delivered'), findsOneWidget);

      realtime.emit(
        const RealtimeMessageRead(
          conversationId: 'conv-1',
          readerId: 'user-dawit',
          messageIds: ['m-mine'],
          readAt: '2026-12-17T10:11:00.000Z',
        ),
      );
      await tester.pumpAndSettle();
      expect(find.byTooltip('Read'), findsOneWidget);
      expect(find.byTooltip('Delivered'), findsNothing);
    });

    testWidgets(
        'shows incoming realtime messages with Unicode text and marks them read',
        (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final api = FakeMessagingApi(
        conversations: [_conversation()],
        messages: history(),
      );
      final realtime = FakeRealtimeClient();
      await tester.pumpWidget(_app(api: api, realtime: realtime));
      await _openChat(tester);
      final readsBefore = api.markReadCalls;

      realtime.emit(
        RealtimeMessageNew(
          conversationId: 'conv-1',
          message: _message(
            id: 'm-live',
            sender: _dawitSender,
            body: 'ሰላም ሰላም!',
            createdAt: '2026-12-17T10:20:00.000Z',
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('ሰላም ሰላም!'), findsOneWidget);
      expect(api.markReadCalls, greaterThan(readsBefore));
    });

    testWidgets('deletes only my own message and shows a tombstone', (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final api = FakeMessagingApi(
        conversations: [_conversation()],
        messages: history(),
      );
      final realtime = FakeRealtimeClient();
      await tester.pumpWidget(_app(api: api, realtime: realtime));
      await _openChat(tester);

      // Long-pressing another user's message opens the report screen.
      await tester.longPress(find.text('Selam! Are you coming?'));
      await tester.pumpAndSettle();
      expect(find.text('Report message'), findsOneWidget);
      expect(find.text('Delete this message?'), findsNothing);
      await tester.pageBack();
      await tester.pumpAndSettle();

      await tester.longPress(find.text('Selam Dawit!'));
      await tester.pumpAndSettle();
      expect(find.text('Delete this message?'), findsOneWidget);
      expect(
        find.text('The message will show as deleted for both people.'),
        findsOneWidget,
      );

      await tester.tap(find.text('Delete'));
      await tester.pumpAndSettle();
      expect(api.calls, contains('delete:m-mine'));
      expect(find.text('This message was deleted.'), findsOneWidget);
      expect(find.text('Selam Dawit!'), findsNothing);
    });

    testWidgets('applies message:deleted events from other devices', (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final api = FakeMessagingApi(
        conversations: [_conversation()],
        messages: history(),
      );
      final realtime = FakeRealtimeClient();
      await tester.pumpWidget(_app(api: api, realtime: realtime));
      await _openChat(tester);

      realtime.emit(
        const RealtimeMessageDeleted(
          conversationId: 'conv-1',
          messageId: 'm-mine',
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('This message is deleted.'), findsNothing);
      expect(find.text('This message was deleted.'), findsOneWidget);
      expect(find.text('Selam Dawit!'), findsNothing);
    });

    testWidgets('shows the connection-lost banner and reloads on reconnect', (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final api = FakeMessagingApi(
        conversations: [_conversation()],
        messages: history(),
      );
      final realtime = FakeRealtimeClient();
      await tester.pumpWidget(_app(api: api, realtime: realtime));
      await _openChat(tester);

      realtime.emit(const RealtimeConnectionChanged(false));
      await tester.pumpAndSettle();
      expect(find.text('Connection lost. Reconnecting...'), findsOneWidget);

      realtime.emit(const RealtimeConnectionChanged(true));
      await tester.pumpAndSettle();
      expect(find.text('Connection lost. Reconnecting...'), findsNothing);
      expect(find.text('Selam Dawit!'), findsOneWidget);
    });

    testWidgets('loads older history pages when scrolling to the top', (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final manyMessages = [
        for (var index = 30; index >= 1; index -= 1)
          _message(
            id: 'm-$index',
            sender: index.isEven ? _dawitSender : _selamSender,
            body: 'History message number $index',
            status: MessageDeliveryStatus.read,
            createdAt:
                '2026-12-17T10:${index.toString().padLeft(2, '0')}:00.000Z',
          ),
      ];
      final api = FakeMessagingApi(
        conversations: [_conversation()],
        messages: manyMessages,
        olderMessages: [
          _message(
            id: 'm-oldest',
            sender: _dawitSender,
            body: 'Oldest saved message',
            status: MessageDeliveryStatus.read,
            createdAt: '2026-12-16T09:00:00.000Z',
          ),
        ],
      );
      final realtime = FakeRealtimeClient();
      await tester.pumpWidget(_app(api: api, realtime: realtime));
      await _openChat(tester);
      expect(api.calls, isNot(contains('older')));
      expect(find.text('Oldest saved message'), findsNothing);

      await tester.drag(find.byType(ListView), const Offset(0, 3000));
      await tester.pumpAndSettle();
      if (!api.calls.contains('older')) {
        await tester.drag(find.byType(ListView), const Offset(0, 3000));
        await tester.pumpAndSettle();
      }
      expect(api.calls, contains('older'));
      expect(find.text('Oldest saved message'), findsOneWidget);
    });

    testWidgets('shows an error state and retries loading the chat', (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final api = FakeMessagingApi(
        conversations: [_conversation()],
        messages: history(),
        chatLoadError: const AuthApiException(AuthError.network),
      );
      final realtime = FakeRealtimeClient();
      await tester.pumpWidget(_app(api: api, realtime: realtime));
      await _openChat(tester);

      expect(find.text('Could not load this chat'), findsOneWidget);
      api.chatLoadError = null;
      await tester.tap(find.text('Try again'));
      await tester.pumpAndSettle();

      expect(find.text('Selam Dawit!'), findsOneWidget);
    });

    testWidgets('renders Amharic labels and Unicode message text', (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final api = FakeMessagingApi(
        conversations: [_conversation()],
        messages: history(),
      );
      final realtime = FakeRealtimeClient();
      await tester.pumpWidget(
        _app(api: api, realtime: realtime, locale: const Locale('am')),
      );
      await tester.pump(const Duration(milliseconds: 1700));
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(Icons.chat_bubble_outline_rounded));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Dawit Kebede').first);
      await tester.pumpAndSettle();

      expect(find.text('መስመር ላይ'), findsOneWidget);
      expect(find.text('መልእክት ይጻፉ...'), findsOneWidget);
      expect(find.text('Selam! Are you coming?'), findsOneWidget);
    });
  });

  group('Incoming calls', () {
    testWidgets('opens incoming call screen from home and declines', (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final api = FakeMessagingApi(conversations: [_conversation()]);
      final realtime = FakeRealtimeClient();
      final callsApi = FakeCallsApi();
      await tester.pumpWidget(
        _app(api: api, realtime: realtime, callsApi: callsApi),
      );
      await tester.pump(const Duration(milliseconds: 1700));
      await tester.pumpAndSettle();
      expect(find.text('Home'), findsWidgets);

      realtime.emit(
        const RealtimeCallIncoming(
          callId: 'call-1',
          callerId: 'user-dawit',
          type: 'video',
          callerUsername: 'dawit_kebede',
          callerDisplayName: 'Dawit Kebede',
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('Incoming video call'), findsOneWidget);
      expect(find.text('Dawit Kebede'), findsOneWidget);
      await tester.tap(find.byTooltip('Decline call'));
      await tester.pumpAndSettle();

      expect(callsApi.declinedIds, ['call-1']);
      expect(find.text('Incoming video call'), findsNothing);
      expect(find.text('Home'), findsWidgets);
    });
  });

  testWidgets('chat route redirects signed-out users to login', (tester) async {
    _setPhoneViewport(tester);
    final container = ProviderContainer(
      overrides: [
        authApiProvider.overrideWithValue(TestAuthApi()),
        tokenStoreProvider.overrideWithValue(TestTokenStore()),
        localeProvider.overrideWith((ref) => null),
        themeModeProvider.overrideWith((ref) => ThemeMode.dark),
      ],
    );
    addTearDown(container.dispose);
    final GoRouter router = container.read(appRouterProvider);
    router.go('/chats/conv-1');

    await tester.pumpWidget(
      UncontrolledProviderScope(
        container: container,
        child: const LemonLinkApp(),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Welcome back'), findsOneWidget);
  });
}
