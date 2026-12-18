import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:lemonlink/app.dart';
import 'package:lemonlink/core/localization/locale_provider.dart';
import 'package:lemonlink/core/router/app_router.dart';
import 'package:lemonlink/core/theme/theme_mode_provider.dart';
import 'package:lemonlink/core/widgets/widgets.dart';
import 'package:lemonlink/features/auth/application/auth_api.dart';
import 'package:lemonlink/features/auth/application/auth_controller.dart';
import 'package:lemonlink/features/auth/application/auth_models.dart';
import 'package:lemonlink/features/auth/application/token_store.dart';
import 'package:lemonlink/features/profile/application/profile_api.dart';
import 'package:lemonlink/features/profile/application/profile_controller.dart';
import 'package:lemonlink/features/profile/application/profile_image_picker.dart';
import 'package:lemonlink/features/profile/application/profile_models.dart';

class TestTokenStore implements TokenStore {
  TestTokenStore([this.tokens]);

  AuthTokens? tokens;

  @override
  Future<void> clear() async {
    tokens = null;
  }

  @override
  Future<AuthTokens?> read() async => tokens;

  @override
  Future<void> write(AuthTokens value) async {
    tokens = value;
  }
}

const _selam = AuthUser(
  id: 'user-selam',
  username: 'selam',
  displayName: 'Selam',
  email: 'selam@example.com',
);

class TestAuthApi implements AuthApi {
  TestAuthApi({this.user = _selam});

  AuthUser user;

  AuthSession _session() => AuthSession(
        user: user,
        tokens: const AuthTokens(
          accessToken: 'access-1',
          refreshToken: 'refresh-1',
        ),
      );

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
  }) async {
    user = AuthUser(
      id: user.id,
      username: user.username,
      displayName: displayName ?? user.displayName,
      email: user.email,
      phone: user.phone,
      bio: bio ?? user.bio,
      localeCode: locale ?? user.localeCode,
    );
    return user;
  }
}

class FakeProfileApi implements ProfileApi {
  FakeProfileApi(
      {MyProfile? myProfile, Map<String, PublicProfile>? publicProfiles})
      : _myProfile = myProfile ??
            const MyProfile(
              id: 'user-selam',
              username: 'selam_tadesse',
              displayName: 'Selam Tadesse',
              bio: 'Coffee, culture, and community.',
              locale: 'en',
            ),
        _publicProfiles = publicProfiles ?? {};

  MyProfile _myProfile;
  final Map<String, PublicProfile> _publicProfiles;
  Object? loadError;
  Object? publicError;
  Object? updateError;
  Object? avatarError;
  final List<Map<String, String?>> updateCalls = [];
  final List<String> uploadedFilenames = [];
  int getMyProfileCalls = 0;

  @override
  Future<MyProfile> getMyProfile(String accessToken) async {
    getMyProfileCalls += 1;
    final error = loadError;
    if (error != null) {
      throw error;
    }
    return _myProfile;
  }

  @override
  Future<MyProfile> createMyProfile(
    String accessToken, {
    required String displayName,
    String? bio,
    String locale = 'en',
  }) async {
    _myProfile = MyProfile(
      id: _myProfile.id,
      username: _myProfile.username,
      displayName: displayName,
      bio: bio,
      locale: locale,
    );
    return _myProfile;
  }

  @override
  Future<MyProfile> updateMyProfile(
    String accessToken, {
    String? displayName,
    String? bio,
    String? locale,
  }) async {
    updateCalls.add({
      'displayName': displayName,
      'bio': bio,
      'locale': locale,
    });
    final error = updateError;
    if (error != null) {
      throw error;
    }
    _myProfile = MyProfile(
      id: _myProfile.id,
      username: _myProfile.username,
      displayName: displayName ?? _myProfile.displayName,
      bio: bio ?? _myProfile.bio,
      avatarUrl: _myProfile.avatarUrl,
      coverUrl: _myProfile.coverUrl,
      locale: locale ?? _myProfile.locale,
    );
    return _myProfile;
  }

  @override
  Future<MyProfile> uploadAvatar(
    String accessToken,
    List<int> bytes,
    String filename,
  ) async {
    uploadedFilenames.add(filename);
    final error = avatarError;
    if (error != null) {
      throw error;
    }
    _myProfile = MyProfile(
      id: _myProfile.id,
      username: _myProfile.username,
      displayName: _myProfile.displayName,
      bio: _myProfile.bio,
      avatarUrl: '/media/avatars/uploaded.png',
      coverUrl: _myProfile.coverUrl,
      locale: _myProfile.locale,
    );
    return _myProfile;
  }

  @override
  Future<PublicProfile> getPublicProfile(
    String accessToken,
    String username,
  ) async {
    final error = publicError;
    if (error != null) {
      throw error;
    }
    final profile = _publicProfiles[username];
    if (profile == null) {
      throw const AuthApiException(
        AuthError.notFound,
        code: 'PROFILE_NOT_FOUND',
      );
    }
    return profile;
  }
}

class FakeImagePicker implements ProfileImagePicker {
  FakeImagePicker({this.image});

  PickedProfileImage? image;
  int pickCalls = 0;

  @override
  Future<PickedProfileImage?> pickImage() async {
    pickCalls += 1;
    return image;
  }
}

final _tokens = const AuthTokens(
  accessToken: 'access-1',
  refreshToken: 'refresh-1',
);

Widget _app({
  required FakeProfileApi profileApi,
  TestAuthApi? authApi,
  TokenStore? store,
  FakeImagePicker? picker,
  Locale? locale,
  ThemeMode themeMode = ThemeMode.dark,
}) {
  return ProviderScope(
    overrides: [
      authApiProvider.overrideWithValue(authApi ?? TestAuthApi()),
      tokenStoreProvider.overrideWithValue(store ?? TestTokenStore(_tokens)),
      profileApiProvider.overrideWithValue(profileApi),
      profileImagePickerProvider.overrideWithValue(
        picker ?? FakeImagePicker(),
      ),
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

Future<void> _openProfileTab(WidgetTester tester) async {
  await tester.pump(const Duration(milliseconds: 1700));
  await tester.pumpAndSettle();
  await tester.tap(find.text('Profile'));
  await tester.pumpAndSettle();
}

Future<void> _openEditProfile(WidgetTester tester) async {
  await _openProfileTab(tester);
  await tester.tap(find.text('Edit profile'));
  await tester.pumpAndSettle();
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('Own profile screen', () {
    testWidgets('loads the profile tab from GET /profiles/me', (tester) async {
      _setPhoneViewport(tester);
      final api = FakeProfileApi();
      await tester.pumpWidget(_app(profileApi: api));
      await _openProfileTab(tester);

      expect(find.text('Selam Tadesse'), findsOneWidget);
      expect(find.text('@selam_tadesse'), findsOneWidget);
      expect(find.text('Coffee, culture, and community.'), findsOneWidget);
      expect(find.text('Edit profile'), findsOneWidget);
      expect(find.text('Public Posts'), findsOneWidget);
      expect(find.text('Posts will appear here in a later milestone.'),
          findsOneWidget);
      expect(api.getMyProfileCalls, 1);
    });

    testWidgets('shows loading and an error state with retry', (tester) async {
      _setPhoneViewport(tester);
      final api = FakeProfileApi()
        ..loadError = const AuthApiException(AuthError.network);
      await tester.pumpWidget(_app(profileApi: api));
      await _openProfileTab(tester);

      expect(find.text('Could not load this profile.'), findsOneWidget);
      expect(
        find.text(
            'Could not reach the server. Check your connection and try again.'),
        findsOneWidget,
      );

      api.loadError = null;
      await tester.tap(find.text('Try again'));
      await tester.pumpAndSettle();

      expect(find.text('Selam Tadesse'), findsOneWidget);
      expect(find.text('Edit profile'), findsOneWidget);
    });

    testWidgets('renders Amharic names and labels with Unicode text',
        (tester) async {
      _setPhoneViewport(tester);
      final api = FakeProfileApi(
        myProfile: const MyProfile(
          id: 'user-selam',
          username: 'selam_tadesse',
          displayName: 'ሰላም ታደሰ',
          bio: 'ቡና፣ ባህል እና ማህበረሰብ።',
          locale: 'am',
        ),
      );
      await tester
          .pumpWidget(_app(profileApi: api, locale: const Locale('am')));
      await tester.pump(const Duration(milliseconds: 1700));
      await tester.pumpAndSettle();
      await tester.tap(find.text('መገለጫ'));
      await tester.pumpAndSettle();

      expect(find.text('ሰላም ታደሰ'), findsOneWidget);
      expect(find.text('@selam_tadesse'), findsOneWidget);
      expect(find.text('ቡና፣ ባህል እና ማህበረሰብ።'), findsOneWidget);
      expect(find.text('መገለጫ አስተካክል'), findsOneWidget);
    });
  });

  group('Edit profile screen', () {
    testWidgets('prefills the form and saves changes through PATCH',
        (tester) async {
      _setPhoneViewport(tester);
      final api = FakeProfileApi();
      final store = TestTokenStore(_tokens);
      await tester.pumpWidget(_app(profileApi: api, store: store));
      await _openEditProfile(tester);

      expect(find.text('Edit profile'), findsOneWidget);
      final fields = find.byType(TextFormField);
      expect(
        tester.widget<TextFormField>(fields.at(0)).controller?.text,
        'Selam Tadesse',
      );
      expect(
        tester.widget<TextFormField>(fields.at(1)).controller?.text,
        'Coffee, culture, and community.',
      );

      await tester.enterText(fields.at(0), 'Selam T.');
      await tester.enterText(fields.at(1), 'Updated bio');
      await tester.tap(find.text('አማርኛ'));
      await tester.pump();

      final save = find.widgetWithText(AppButton, 'Save changes');
      await tester.ensureVisible(save);
      await tester.pumpAndSettle();
      await tester.tap(save);
      await tester.pumpAndSettle();

      expect(api.updateCalls, hasLength(1));
      expect(api.updateCalls.first, {
        'displayName': 'Selam T.',
        'bio': 'Updated bio',
        'locale': 'am',
      });
      expect(find.text('Selam T.'), findsOneWidget);
      expect(find.text('Updated bio'), findsOneWidget);
      expect(store.tokens, isNotNull);
    });

    testWidgets('shows validation errors and API save error', (tester) async {
      _setPhoneViewport(tester);
      final api = FakeProfileApi()
        ..updateError = const AuthApiException(AuthError.validation);
      await tester.pumpWidget(_app(profileApi: api));
      await _openEditProfile(tester);

      final fields = find.byType(TextFormField);
      await tester.enterText(fields.at(0), '');
      final save = find.widgetWithText(AppButton, 'Save changes');
      await tester.ensureVisible(save);
      await tester.pumpAndSettle();
      await tester.tap(save);
      await tester.pumpAndSettle();
      expect(find.text('Enter a display name.'), findsOneWidget);

      await tester.enterText(fields.at(0), 'Selam');
      await tester.ensureVisible(save);
      await tester.pumpAndSettle();
      await tester.tap(save);
      await tester.pumpAndSettle();

      expect(api.updateCalls, hasLength(1));
      expect(
        find.text('Some details are not valid. Check them and try again.'),
        findsOneWidget,
      );
      expect(find.text('Edit profile'), findsOneWidget);
    });

    testWidgets('uploads a selected profile photo', (tester) async {
      _setPhoneViewport(tester);
      final api = FakeProfileApi();
      final picker = FakeImagePicker(
        image: PickedProfileImage(
          bytes: Uint8List.fromList([0x89, 0x50, 0x4e, 0x47]),
          filename: 'photo.png',
        ),
      );
      await tester.pumpWidget(_app(profileApi: api, picker: picker));
      await _openEditProfile(tester);

      final change = find.widgetWithText(AppButton, 'Change photo');
      await tester.ensureVisible(change);
      await tester.pumpAndSettle();
      await tester.tap(change);
      await tester.pumpAndSettle();

      expect(picker.pickCalls, 1);
      expect(api.uploadedFilenames, ['photo.png']);
      expect(find.text('Profile photo updated.'), findsOneWidget);
    });

    testWidgets('shows an error when the selected image is rejected',
        (tester) async {
      _setPhoneViewport(tester);
      final api = FakeProfileApi()
        ..avatarError = const AuthApiException(
          AuthError.invalidMedia,
          code: 'INVALID_MEDIA_TYPE',
        );
      final picker = FakeImagePicker(
        image: PickedProfileImage(
          bytes: Uint8List.fromList([1, 2, 3]),
          filename: 'fake.png',
        ),
      );
      await tester.pumpWidget(_app(profileApi: api, picker: picker));
      await _openEditProfile(tester);

      final change = find.widgetWithText(AppButton, 'Change photo');
      await tester.ensureVisible(change);
      await tester.pumpAndSettle();
      await tester.tap(change);
      await tester.pumpAndSettle();

      expect(find.text('Choose a JPEG, PNG, or WebP image.'), findsOneWidget);
    });
  });

  group('Public profile and protected navigation', () {
    testWidgets('opens a public profile and shows only basic fields',
        (tester) async {
      _setPhoneViewport(tester);
      final profileApi = FakeProfileApi(
        publicProfiles: {
          'dawit_kebede': const PublicProfile(
            id: 'user-dawit',
            username: 'dawit_kebede',
            displayName: 'Dawit Kebede',
            bio: 'Coffee and community.',
          ),
        },
      );
      final container = ProviderContainer(
        overrides: [
          authApiProvider.overrideWithValue(TestAuthApi()),
          tokenStoreProvider.overrideWithValue(TestTokenStore(_tokens)),
          profileApiProvider.overrideWithValue(profileApi),
          profileImagePickerProvider.overrideWithValue(FakeImagePicker()),
          localeProvider.overrideWith((ref) => null),
          themeModeProvider.overrideWith((ref) => ThemeMode.dark),
        ],
      );
      addTearDown(container.dispose);
      await container.read(authControllerProvider.notifier).restoreSession();
      final GoRouter router = container.read(appRouterProvider);
      router.go('/profile/dawit_kebede');

      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: container,
          child: const LemonLinkApp(),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('Dawit Kebede'), findsOneWidget);
      expect(find.text('@dawit_kebede'), findsOneWidget);
      expect(find.text('Coffee and community.'), findsOneWidget);
      expect(find.text('Edit profile'), findsNothing);
      expect(find.text('Public Posts'), findsOneWidget);
    });

    testWidgets('shows not-available state for blocked or missing profiles',
        (tester) async {
      _setPhoneViewport(tester);
      final profileApi = FakeProfileApi();
      final container = ProviderContainer(
        overrides: [
          authApiProvider.overrideWithValue(TestAuthApi()),
          tokenStoreProvider.overrideWithValue(TestTokenStore(_tokens)),
          profileApiProvider.overrideWithValue(profileApi),
          profileImagePickerProvider.overrideWithValue(FakeImagePicker()),
          localeProvider.overrideWith((ref) => null),
          themeModeProvider.overrideWith((ref) => ThemeMode.dark),
        ],
      );
      addTearDown(container.dispose);
      await container.read(authControllerProvider.notifier).restoreSession();
      final GoRouter router = container.read(appRouterProvider);
      router.go('/profile/blocked_user');

      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: container,
          child: const LemonLinkApp(),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('Could not load this profile.'), findsOneWidget);
      expect(find.text('This profile is not available.'), findsOneWidget);
      expect(find.text('Edit profile'), findsNothing);
    });

    testWidgets('signed-out users are redirected from profile routes to login',
        (tester) async {
      _setPhoneViewport(tester);
      final container = ProviderContainer(
        overrides: [
          authApiProvider.overrideWithValue(TestAuthApi()),
          tokenStoreProvider.overrideWithValue(TestTokenStore()),
          profileApiProvider.overrideWithValue(FakeProfileApi()),
          profileImagePickerProvider.overrideWithValue(FakeImagePicker()),
          localeProvider.overrideWith((ref) => null),
          themeModeProvider.overrideWith((ref) => ThemeMode.dark),
        ],
      );
      addTearDown(container.dispose);
      final GoRouter router = container.read(appRouterProvider);
      router.go('/profile/edit');

      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: container,
          child: const LemonLinkApp(),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('Welcome back'), findsOneWidget);
      expect(find.text('Edit profile'), findsNothing);
    });
  });
}
