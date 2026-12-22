import 'dart:convert';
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
import 'package:lemonlink/features/stories/application/stories_api.dart';
import 'package:lemonlink/features/stories/application/stories_controller.dart';
import 'package:lemonlink/features/stories/application/stories_models.dart';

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

class _FakeImagePicker implements ProfileImagePicker {
  @override
  Future<PickedProfileImage?> pickImage() async => PickedProfileImage(
        bytes: Uint8List.fromList(
          base64Decode(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
          ),
        ),
        filename: 'story.png',
      );
}

class _EmptyFeedApi implements FeedApi {
  @override
  Future<FeedPage> getFeed(
    String accessToken, {
    int limit = 20,
    String? cursor,
  }) async =>
      const FeedPage(items: [], nextCursor: null);

  @override
  Future<FeedPost> getPost(String accessToken, String postId) =>
      throw UnimplementedError();

  @override
  Future<FeedPost> createPost(
    String accessToken, {
    String body = '',
    String? mediaUrl,
    String visibility = 'public',
  }) =>
      throw UnimplementedError();

  @override
  Future<FeedPost> updatePost(
    String accessToken,
    String postId, {
    String? body,
    String? mediaUrl,
    String? visibility,
  }) =>
      throw UnimplementedError();

  @override
  Future<void> deletePost(String accessToken, String postId) =>
      throw UnimplementedError();

  @override
  Future<String> uploadMedia(
    String accessToken,
    Uint8List bytes,
    String filename,
  ) =>
      throw UnimplementedError();
}

const _selamAuthor = StoryAuthor(
  id: 'user-selam',
  username: 'selam',
  displayName: 'Selam Tadesse',
);
const _dawitAuthor = StoryAuthor(
  id: 'user-dawit',
  username: 'dawit_kebede',
  displayName: 'Dawit Kebede',
);

Story _story({
  required String id,
  required StoryAuthor author,
  String? caption,
  String? mediaUrl,
  String visibility = 'public',
}) {
  return Story(
    id: id,
    author: author,
    caption: caption,
    mediaUrl: mediaUrl,
    visibility: visibility,
    createdAt: '2026-12-18T10:00:00.000Z',
    expiresAt: '2026-12-19T10:00:00.000Z',
  );
}

class FakeStoriesApi implements StoriesApi {
  FakeStoriesApi({List<StoryGroup>? groups}) : groups = [...?groups];

  final List<StoryGroup> groups;
  final List<String> calls = [];
  String? lastCaption;
  String? lastMediaUrl;
  String? lastVisibility;
  int _nextId = 100;

  @override
  Future<StoryFeed> getStories(String accessToken) async {
    calls.add('getStories');
    return StoryFeed(groups: [...groups]);
  }

  @override
  Future<Story> createStory(
    String accessToken, {
    String? caption,
    String? mediaUrl,
    String visibility = 'public',
  }) async {
    calls.add('createStory');
    lastCaption = caption;
    lastMediaUrl = mediaUrl;
    lastVisibility = visibility;
    final created = _story(
      id: 'story-${_nextId++}',
      author: _selamAuthor,
      caption: caption == null || caption.isEmpty ? null : caption,
      mediaUrl: mediaUrl,
      visibility: visibility,
    );
    final index =
        groups.indexWhere((group) => group.author.id == _selamAuthor.id);
    if (index == -1) {
      groups.insert(0, StoryGroup(author: _selamAuthor, stories: [created]));
    } else {
      groups[index] = StoryGroup(
        author: _selamAuthor,
        stories: [created, ...groups[index].stories],
      );
    }
    return created;
  }

  @override
  Future<void> deleteStory(String accessToken, String storyId) async {
    calls.add('deleteStory:$storyId');
    for (var index = groups.length - 1; index >= 0; index--) {
      final remaining =
          groups[index].stories.where((story) => story.id != storyId).toList();
      if (remaining.isEmpty) {
        groups.removeAt(index);
      } else {
        groups[index] = StoryGroup(
          author: groups[index].author,
          stories: remaining,
        );
      }
    }
  }

  @override
  Future<String> uploadMedia(
    String accessToken,
    Uint8List bytes,
    String filename,
  ) async {
    calls.add('uploadMedia');
    return '/media/stories/uploaded.png';
  }
}

Widget _app({
  required FakeStoriesApi storiesApi,
  ProfileImagePicker? imagePicker,
  bool signedIn = true,
}) {
  return ProviderScope(
    overrides: [
      authApiProvider.overrideWithValue(TestAuthApi()),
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
      feedApiProvider.overrideWithValue(_EmptyFeedApi()),
      storiesApiProvider.overrideWithValue(storiesApi),
      profileApiProvider.overrideWithValue(FakeProfileApi()),
      profileImagePickerProvider
          .overrideWithValue(imagePicker ?? _NoopImagePicker()),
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

  group('Stories', () {
    testWidgets('shows the stories row and creates a connections-only story', (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final api = FakeStoriesApi(
        groups: [
          StoryGroup(
            author: _dawitAuthor,
            stories: [
              _story(
                id: 'story-dawit',
                author: _dawitAuthor,
                caption: 'Dawit story',
              ),
            ],
          ),
        ],
      );

      await tester.pumpWidget(_app(storiesApi: api));
      await _openHome(tester);

      expect(find.text('Your story'), findsOneWidget);
      expect(find.text('Dawit'), findsOneWidget);
      expect(api.calls, contains('getStories'));

      await tester.tap(find.text('Your story'));
      await tester.pumpAndSettle();
      expect(find.text('Create story'), findsOneWidget);

      await tester.enterText(find.byType(TextField).first, 'Coffee ceremony');
      await tester.tap(find.text('Connections only'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Share story'));
      await tester.pumpAndSettle();

      expect(api.calls, contains('createStory'));
      expect(api.lastCaption, 'Coffee ceremony');
      expect(api.lastVisibility, 'connections');
      expect(find.text('Your story'), findsOneWidget);
      expect(find.text('Selam'), findsNothing);
      expect(find.text('Dawit'), findsOneWidget);
      expect(
        find.byWidgetPredicate(
          (widget) => widget is AnimatedScale && widget.scale > 1.0,
        ),
        findsOneWidget,
      );

      await tester.pump(const Duration(seconds: 4));
      await tester.pumpAndSettle();
      expect(
        find.byWidgetPredicate(
          (widget) => widget is AnimatedScale && widget.scale > 1.0,
        ),
        findsNothing,
      );
    });

    testWidgets('uploads a story photo and publishes a media story', (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final api = FakeStoriesApi();

      await tester.pumpWidget(
        _app(storiesApi: api, imagePicker: _FakeImagePicker()),
      );
      await _openHome(tester);

      await tester.tap(find.text('Your story'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Add photo'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Share story'));
      await tester.pumpAndSettle();

      expect(api.calls, contains('uploadMedia'));
      expect(api.calls, contains('createStory'));
      expect(api.lastMediaUrl, '/media/stories/uploaded.png');
      expect(api.lastVisibility, 'public');
    });

    testWidgets(
        'opens the viewer, moves between stories, and deletes own stories', (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final api = FakeStoriesApi(
        groups: [
          StoryGroup(
            author: _selamAuthor,
            stories: [
              _story(
                id: 'story-s2',
                author: _selamAuthor,
                caption: 'Second story',
                visibility: 'connections',
              ),
              _story(
                id: 'story-s1',
                author: _selamAuthor,
                caption: 'First story',
              ),
            ],
          ),
        ],
      );

      await tester.pumpWidget(_app(storiesApi: api));
      await _openHome(tester);

      expect(find.text('Your story'), findsOneWidget);
      expect(find.text('Selam'), findsNothing);
      await tester.tap(find.text('Your story'));
      await tester.pumpAndSettle();
      expect(find.text('Second story'), findsOneWidget);
      expect(find.text('1/2'), findsOneWidget);
      expect(find.byTooltip('Delete story'), findsOneWidget);

      await tester.tap(find.byIcon(Icons.chevron_right_rounded));
      await tester.pumpAndSettle();
      expect(find.text('First story'), findsOneWidget);
      expect(find.text('2/2'), findsOneWidget);

      await tester.tap(find.byTooltip('Delete story'));
      await tester.pumpAndSettle();
      expect(find.text('Delete story?'), findsOneWidget);
      await tester.tap(find.text('Delete story').last);
      await tester.pumpAndSettle();

      expect(api.calls, contains('deleteStory:story-s1'));
      expect(find.text('Second story'), findsOneWidget);
      expect(find.text('1/1'), findsOneWidget);

      await tester.tap(find.byTooltip('Delete story'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Delete story').last);
      await tester.pumpAndSettle();

      expect(api.calls, contains('deleteStory:story-s2'));
      expect(find.text('Your story'), findsOneWidget);
      expect(find.text('Selam'), findsNothing);
    });

    testWidgets('hides the delete action on another user story', (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final api = FakeStoriesApi(
        groups: [
          StoryGroup(
            author: _dawitAuthor,
            stories: [
              _story(
                id: 'story-dawit',
                author: _dawitAuthor,
                caption: 'Dawit story',
              ),
            ],
          ),
        ],
      );

      await tester.pumpWidget(_app(storiesApi: api));
      await _openHome(tester);

      await tester.tap(find.text('Dawit'));
      await tester.pumpAndSettle();
      expect(find.text('Dawit story'), findsOneWidget);
      expect(find.text('Dawit Kebede'), findsOneWidget);
      expect(find.byTooltip('Delete story'), findsNothing);
    });

    testWidgets('shows story media in a 9:16 cropped frame', (tester) async {
      _setPhoneViewport(tester);
      final api = FakeStoriesApi(
        groups: [
          StoryGroup(
            author: _dawitAuthor,
            stories: [
              _story(
                id: 'story-dawit',
                author: _dawitAuthor,
                mediaUrl: '/media/stories/dawit.png',
              ),
            ],
          ),
        ],
      );

      await tester.pumpWidget(_app(storiesApi: api));
      await _openHome(tester);
      await tester.tap(find.text('Dawit'));
      await tester.pumpAndSettle();

      final frame = tester.widget<AspectRatio>(
        find.byWidgetPredicate(
          (widget) =>
              widget is AspectRatio &&
              (widget.aspectRatio - 9 / 16).abs() < 0.001,
        ),
      );
      expect(frame.aspectRatio, closeTo(9 / 16, 0.001));
      final image = tester.widget<Image>(find.byType(Image));
      expect(image.fit, BoxFit.cover);
    });

    testWidgets('signed-out users are redirected from story routes to login', (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final container = ProviderContainer(
        overrides: [
          authApiProvider.overrideWithValue(TestAuthApi()),
          tokenStoreProvider.overrideWithValue(TestTokenStore()),
          feedApiProvider.overrideWithValue(_EmptyFeedApi()),
          storiesApiProvider.overrideWithValue(FakeStoriesApi()),
          profileApiProvider.overrideWithValue(FakeProfileApi()),
          profileImagePickerProvider.overrideWithValue(_NoopImagePicker()),
          localeProvider.overrideWith((ref) => null),
          themeModeProvider.overrideWith((ref) => ThemeMode.dark),
        ],
      );
      addTearDown(container.dispose);
      final GoRouter router = container.read(appRouterProvider);
      router.go('/stories/create');

      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: container,
          child: const LemonLinkApp(),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('Welcome back'), findsOneWidget);

      router.go('/stories/user-dawit');
      await tester.pumpAndSettle();
      expect(find.text('Welcome back'), findsOneWidget);
    });
  });
}
