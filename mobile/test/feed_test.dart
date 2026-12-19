import 'dart:typed_data';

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
import 'package:lemonlink/features/feed/application/feed_api.dart';
import 'package:lemonlink/features/feed/application/feed_controller.dart';
import 'package:lemonlink/features/feed/application/feed_models.dart';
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

const _minorUser = AuthUser(
  id: 'user-hana',
  username: 'hana',
  displayName: 'Hana Bekele',
  email: 'hana@example.com',
  ageBand: '13-17',
);

class TestAuthApi implements AuthApi {
  TestAuthApi([this.user = _user]);

  final AuthUser user;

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
  Future<AuthUser> getMe(String accessToken) async => user;

  @override
  Future<AuthUser> updateMe(
    String accessToken, {
    String? displayName,
    String? bio,
    String? locale,
  }) async =>
      user;

  AuthSession _session() => AuthSession(
        user: user,
        tokens: const AuthTokens(
          accessToken: 'access-1',
          refreshToken: 'refresh-1',
        ),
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
  ) async =>
      const PublicProfile(
        id: 'user-dawit',
        username: 'dawit_kebede',
        displayName: 'Dawit Kebede',
      );
}

class _NoopImagePicker implements ProfileImagePicker {
  @override
  Future<PickedProfileImage?> pickImage() async => null;
}

const _selamAuthor = FeedAuthor(
  id: 'user-selam',
  username: 'selam',
  displayName: 'Selam Tadesse',
);
const _dawitAuthor = FeedAuthor(
  id: 'user-dawit',
  username: 'dawit_kebede',
  displayName: 'Dawit Kebede',
);

FeedPost _post({
  required String id,
  required FeedAuthor author,
  required String body,
  String visibility = 'public',
  String? mediaUrl,
}) {
  return FeedPost(
    id: id,
    author: author,
    body: body,
    mediaUrl: mediaUrl,
    visibility: visibility,
    createdAt: '2026-12-18T10:00:00.000Z',
    updatedAt: '2026-12-18T10:00:00.000Z',
  );
}

class FakeFeedApi implements FeedApi {
  FakeFeedApi({List<FeedPost>? posts}) : posts = [...?posts];

  final List<FeedPost> posts;
  final List<String> calls = [];
  String? lastCreateVisibility;
  String? lastCreateBody;
  String? lastUpdateVisibility;
  String? lastUpdateBody;
  String? lastUpdatedPostId;

  @override
  Future<FeedPage> getFeed(
    String accessToken, {
    int limit = 20,
    String? cursor,
  }) async {
    calls.add('getFeed');
    return FeedPage(items: [...posts], nextCursor: null);
  }

  @override
  Future<FeedPost> getPost(String accessToken, String postId) async {
    calls.add('getPost:$postId');
    return posts.firstWhere((post) => post.id == postId);
  }

  @override
  Future<FeedPost> createPost(
    String accessToken, {
    String body = '',
    String? mediaUrl,
    String visibility = 'public',
  }) async {
    calls.add('createPost');
    lastCreateBody = body;
    lastCreateVisibility = visibility;
    final created = _post(
      id: 'post-${posts.length + 1}',
      author: _selamAuthor,
      body: body,
      visibility: visibility,
      mediaUrl: mediaUrl,
    );
    posts.insert(0, created);
    return created;
  }

  @override
  Future<FeedPost> updatePost(
    String accessToken,
    String postId, {
    String? body,
    String? mediaUrl,
    String? visibility,
  }) async {
    calls.add('updatePost:$postId');
    lastUpdatedPostId = postId;
    lastUpdateBody = body;
    lastUpdateVisibility = visibility;
    final index = posts.indexWhere((post) => post.id == postId);
    final old = posts[index];
    final updated = FeedPost(
      id: old.id,
      author: old.author,
      body: body ?? old.body,
      mediaUrl: mediaUrl ?? old.mediaUrl,
      visibility: visibility ?? old.visibility,
      createdAt: old.createdAt,
      updatedAt: '2026-12-18T11:00:00.000Z',
    );
    posts[index] = updated;
    return updated;
  }

  @override
  Future<void> deletePost(String accessToken, String postId) async {
    calls.add('deletePost:$postId');
    posts.removeWhere((post) => post.id == postId);
  }

  @override
  Future<String> uploadMedia(
    String accessToken,
    Uint8List bytes,
    String filename,
  ) async {
    calls.add('uploadMedia');
    return '/media/posts/uploaded.png';
  }
}

Widget _app({
  required FakeFeedApi feedApi,
  bool signedIn = true,
  AuthUser user = _user,
}) {
  return ProviderScope(
    overrides: [
      authApiProvider.overrideWithValue(TestAuthApi(user)),
      tokenStoreProvider.overrideWithValue(
        TestTokenStore(
          signedIn
              ? const AuthTokens(
                  accessToken: 'access-1',
                  refreshToken: 'refresh-1',
                )
              : null,
        ),
      ),
      feedApiProvider.overrideWithValue(feedApi),
      profileApiProvider.overrideWithValue(FakeProfileApi()),
      profileImagePickerProvider.overrideWithValue(_NoopImagePicker()),
      localeProvider.overrideWith((ref) => null),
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

Future<void> _openHome(WidgetTester tester) async {
  await tester.pump(const Duration(milliseconds: 1700));
  await tester.pumpAndSettle();
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('Social feed', () {
    testWidgets('shows posts with author, body, visibility, and media', (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final api = FakeFeedApi(
        posts: [
          _post(
            id: 'post-1',
            author: _selamAuthor,
            body: 'My first post',
            visibility: 'public',
            mediaUrl: '/media/posts/first.png',
          ),
          _post(
            id: 'post-2',
            author: _dawitAuthor,
            body: 'Coffee and community.',
            visibility: 'connections',
          ),
        ],
      );

      await tester.pumpWidget(_app(feedApi: api));
      await _openHome(tester);

      expect(find.text('My first post'), findsOneWidget);
      expect(find.text('Coffee and community.'), findsOneWidget);
      expect(find.text('Dawit Kebede'), findsOneWidget);
      expect(find.text('Public'), findsOneWidget);
      expect(find.text('Connections only'), findsOneWidget);
      expect(api.calls, contains('getFeed'));
    });

    testWidgets('creates a connections-only post and adds it to the feed', (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final api = FakeFeedApi(
        posts: [
          _post(
            id: 'post-1',
            author: _dawitAuthor,
            body: 'Existing post',
          ),
        ],
      );

      await tester.pumpWidget(_app(feedApi: api));
      await _openHome(tester);

      await tester.tap(find.text('Create post').first);
      await tester.pumpAndSettle();

      await tester.enterText(find.byType(TextField).first, 'New Ethiopian dish');
      await tester.tap(find.text('Connections only').last);
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(TextButton, 'Create post'));
      await tester.pumpAndSettle();

      expect(api.calls, contains('createPost'));
      expect(api.lastCreateBody, 'New Ethiopian dish');
      expect(api.lastCreateVisibility, 'connections');
      expect(find.text('New Ethiopian dish'), findsOneWidget);
      expect(find.text('Existing post'), findsOneWidget);
    });

    testWidgets('defaults younger-teen posts to connections and warns before public', (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final api = FakeFeedApi(posts: []);

      await tester.pumpWidget(_app(feedApi: api, user: _minorUser));
      await _openHome(tester);

      await tester.tap(find.text('Create post').first);
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField).first, 'Safe default');
      await tester.tap(find.widgetWithText(TextButton, 'Create post'));
      await tester.pumpAndSettle();
      expect(api.lastCreateVisibility, 'connections');

      await tester.tap(find.text('Create post').first);
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField).first, 'Public choice');
      await tester.tap(find.text('Public').last);
      await tester.pumpAndSettle();
      expect(find.text('Share with everyone?'), findsOneWidget);
      await tester.tap(find.text('Share publicly'));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(TextButton, 'Create post'));
      await tester.pumpAndSettle();
      expect(api.lastCreateVisibility, 'public');
    });

    testWidgets('opens post details and deletes an own post', (tester) async {
      _setPhoneViewport(tester);
      final api = FakeFeedApi(
        posts: [
          _post(
            id: 'post-1',
            author: _selamAuthor,
            body: 'My first post',
          ),
          _post(
            id: 'post-2',
            author: _dawitAuthor,
            body: 'Existing post',
          ),
        ],
      );

      await tester.pumpWidget(_app(feedApi: api));
      await _openHome(tester);

      await tester.tap(find.text('My first post'));
      await tester.pumpAndSettle();
      expect(find.text('Post'), findsOneWidget);
      expect(find.text('Delete post'), findsOneWidget);

      await tester.tap(find.text('Delete post'));
      await tester.pumpAndSettle();
      expect(find.text('Delete post?'), findsOneWidget);
      await tester.tap(find.text('Delete post').last);
      await tester.pumpAndSettle();

      expect(api.calls, contains('deletePost:post-1'));
      expect(find.text('My first post'), findsNothing);
      expect(find.text('Existing post'), findsOneWidget);
    });

    testWidgets('edits an own post body and visibility', (tester) async {
      _setPhoneViewport(tester);
      final api = FakeFeedApi(
        posts: [
          _post(
            id: 'post-1',
            author: _selamAuthor,
            body: 'Before edit',
            visibility: 'connections',
          ),
        ],
      );

      await tester.pumpWidget(_app(feedApi: api));
      await _openHome(tester);

      await tester.tap(find.text('Before edit'));
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(Icons.edit_outlined));
      await tester.pumpAndSettle();

      await tester.enterText(find.byType(TextField).first, 'After edit');
      await tester.tap(find.text('Public').last);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Save changes'));
      await tester.pumpAndSettle();

      expect(api.calls, contains('updatePost:post-1'));
      expect(api.lastUpdateBody, 'After edit');
      expect(api.lastUpdateVisibility, 'public');
      expect(find.text('After edit'), findsOneWidget);
    });

    testWidgets('signed-out users are redirected from post details to login', (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final container = ProviderContainer(
        overrides: [
          authApiProvider.overrideWithValue(TestAuthApi()),
          tokenStoreProvider.overrideWithValue(TestTokenStore()),
          feedApiProvider.overrideWithValue(FakeFeedApi()),
          profileApiProvider.overrideWithValue(FakeProfileApi()),
          profileImagePickerProvider.overrideWithValue(_NoopImagePicker()),
          localeProvider.overrideWith((ref) => null),
          themeModeProvider.overrideWith((ref) => ThemeMode.dark),
        ],
      );
      addTearDown(container.dispose);
      final GoRouter router = container.read(appRouterProvider);
      router.go('/posts/post-1');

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
