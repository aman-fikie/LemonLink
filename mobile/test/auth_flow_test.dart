import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:lemonlink/app.dart';
import 'package:lemonlink/core/localization/locale_provider.dart';
import 'package:lemonlink/core/router/app_router.dart';
import 'package:lemonlink/core/theme/app_theme.dart';
import 'package:lemonlink/core/theme/theme_mode_provider.dart';
import 'package:lemonlink/core/widgets/widgets.dart';
import 'package:lemonlink/features/auth/application/auth_api.dart';
import 'package:lemonlink/features/auth/application/auth_controller.dart';
import 'package:lemonlink/features/auth/application/auth_models.dart';
import 'package:lemonlink/features/auth/application/token_store.dart';
import 'package:lemonlink/features/auth/validation/auth_validators.dart';
import 'package:lemonlink/features/profile/application/profile_api.dart';
import 'package:lemonlink/features/profile/application/profile_controller.dart';
import 'package:lemonlink/features/profile/application/profile_image_picker.dart';
import 'package:lemonlink/features/profile/application/profile_models.dart';
import 'package:lemonlink/l10n/generated/app_localizations.dart';

/// In-memory token store for widget tests.
class InMemoryTokenStore implements TokenStore {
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

/// Fake REST API used by widget tests. It follows the same contract as
/// HttpAuthApi: user + token pairs, rotations, logout invalidation, and error
/// codes mapped to AuthError values.
class FakeAuthApi implements AuthApi {
  FakeAuthApi({this.delay = Duration.zero});

  final Duration delay;
  final List<String> logoutCalls = [];
  final Set<String> takenUsernames = {'abebe_addis'};
  AuthError? nextRegisterError;
  bool expireAccessBeforeUpdate = false;

  final Map<String, String> _passwords = {
    'selam@example.com': 'lemonlink123',
    'selam': 'lemonlink123',
    '+251911234567': 'lemonlink123',
  };
  final Map<String, AuthUser> _users = {
    'selam': const AuthUser(
      id: 'user-selam',
      username: 'selam',
      displayName: 'selam',
      email: 'selam@example.com',
      localeCode: 'en',
    ),
  };
  final Map<String, String> _accessTokens = {};
  final Map<String, String> _refreshTokens = {};
  int _tokenCounter = 0;

  Future<void> _wait() async {
    if (delay > Duration.zero) {
      await Future<void>.delayed(delay);
    }
  }

  AuthSession _newSession(AuthUser user) {
    _tokenCounter += 1;
    final access = 'access-$_tokenCounter';
    final refresh = 'refresh-$_tokenCounter';
    _accessTokens[access] = user.username;
    _refreshTokens[refresh] = user.username;
    return AuthSession(
      user: user,
      tokens: AuthTokens(accessToken: access, refreshToken: refresh),
    );
  }

  AuthUser _userForAccess(String accessToken) {
    final username = _accessTokens[accessToken];
    final user = username == null ? null : _users[username];
    if (user == null) {
      throw const AuthApiException(
        AuthError.sessionExpired,
        code: 'SESSION_REVOKED',
      );
    }
    return user;
  }

  @override
  Future<AuthSession> register({
    required String username,
    String? email,
    String? phone,
    required String password,
    required String dateOfBirth,
    required String displayName,
  }) async {
    await _wait();
    final forced = nextRegisterError;
    nextRegisterError = null;
    if (forced != null) {
      throw AuthApiException(forced);
    }
    final normalized = username.trim().toLowerCase();
    if (takenUsernames.contains(normalized)) {
      throw const AuthApiException(
        AuthError.accountExists,
        code: 'ACCOUNT_EXISTS',
      );
    }
    final user = AuthUser(
      id: 'user-$normalized',
      username: normalized,
      displayName: displayName,
      email: email,
      phone: phone,
    );
    _users[normalized] = user;
    _passwords[normalized] = password;
    if (email != null) {
      _passwords[email.toLowerCase()] = password;
    }
    if (phone != null) {
      _passwords[phone.replaceAll(' ', '')] = password;
    }
    return _newSession(user);
  }

  @override
  Future<AuthSession> login({
    required String identifier,
    required String password,
  }) async {
    await _wait();
    final key = identifier.contains('@')
        ? identifier.toLowerCase()
        : identifier.replaceAll(' ', '');
    final expected = _passwords[key];
    final username = expected == password ? _usernameForKey(key) : null;
    final user = username == null ? null : _users[username];
    if (user == null) {
      throw const AuthApiException(
        AuthError.invalidCredentials,
        code: 'INVALID_CREDENTIALS',
      );
    }
    return _newSession(user);
  }

  String? _usernameForKey(String key) {
    for (final entry in _users.entries) {
      final user = entry.value;
      if (entry.key == key ||
          (user.email != null && user.email!.toLowerCase() == key) ||
          (user.phone != null && user.phone!.replaceAll(' ', '') == key)) {
        return entry.key;
      }
    }
    return null;
  }

  @override
  Future<AuthSession> refresh(String refreshToken) async {
    await _wait();
    final username = _refreshTokens.remove(refreshToken);
    final user = username == null ? null : _users[username];
    if (user == null) {
      throw const AuthApiException(
        AuthError.sessionExpired,
        code: 'REFRESH_TOKEN_REUSED',
      );
    }
    // Issue a new pair and invalidate tokens of the same session family.
    _accessTokens.removeWhere((_, value) => value == username);
    return _newSession(user);
  }

  @override
  Future<void> logout(String accessToken) async {
    await _wait();
    logoutCalls.add(accessToken);
    final username = _accessTokens.remove(accessToken);
    if (username != null) {
      _refreshTokens.removeWhere((_, value) => value == username);
    }
  }

  @override
  Future<AuthUser> getMe(String accessToken) async {
    await _wait();
    return _userForAccess(accessToken);
  }

  @override
  Future<AuthUser> updateMe(
    String accessToken, {
    String? displayName,
    String? bio,
    String? locale,
  }) async {
    await _wait();
    if (expireAccessBeforeUpdate) {
      expireAccessBeforeUpdate = false;
      _accessTokens.remove(accessToken);
      throw const AuthApiException(
        AuthError.sessionExpired,
        code: 'TOKEN_EXPIRED',
      );
    }
    final user = _userForAccess(accessToken);
    final updated = AuthUser(
      id: user.id,
      username: user.username,
      displayName: displayName ?? user.displayName,
      email: user.email,
      phone: user.phone,
      bio: bio ?? user.bio,
      localeCode: locale ?? user.localeCode,
      role: user.role,
      status: user.status,
      ageBand: user.ageBand,
    );
    _users[user.username] = updated;
    return updated;
  }
}

/// Home shell mounts the profile tab, so auth tests provide a static profile
/// API instead of calling the network.
class _StaticProfileApi implements ProfileApi {
  static const _profile = MyProfile(
    id: 'user-selam',
    username: 'selam',
    displayName: 'Selam',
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

Widget _app({
  required FakeAuthApi api,
  required InMemoryTokenStore store,
  Locale? locale,
  ThemeMode themeMode = ThemeMode.dark,
}) {
  return ProviderScope(
    overrides: [
      authApiProvider.overrideWithValue(api),
      tokenStoreProvider.overrideWithValue(store),
      profileApiProvider.overrideWithValue(_StaticProfileApi()),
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

Future<void> _startAndPassSplash(WidgetTester tester) async {
  await tester.pump(const Duration(milliseconds: 1700));
  await tester.pumpAndSettle();
}

Future<void> _skipOnboarding(WidgetTester tester) async {
  await tester.tap(find.text('Skip'));
  await tester.pumpAndSettle();
}

Future<void> _openLogin(WidgetTester tester) async {
  await _startAndPassSplash(tester);
  await _skipOnboarding(tester);
  await _tapButton(tester, 'Log In');
  await tester.pumpAndSettle();
}

Future<void> _openRegister(WidgetTester tester) async {
  await _startAndPassSplash(tester);
  await _skipOnboarding(tester);
  await _tapButton(tester, 'Create account');
  await tester.pumpAndSettle();
}

Future<void> _tapButton(WidgetTester tester, String label) async {
  final finder = find.widgetWithText(AppButton, label);
  expect(finder, findsOneWidget);
  await tester.ensureVisible(finder);
  await tester.pumpAndSettle();
  await tester.tap(finder);
  await tester.pump();
}

Future<void> _fillLogin(
  WidgetTester tester, {
  required String identifier,
  required String password,
}) async {
  final fields = find.byType(TextFormField);
  await tester.enterText(fields.at(0), identifier);
  await tester.enterText(fields.at(1), password);
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('AuthValidators', () {
    late AppLocalizations l10n;

    setUpAll(() async {
      l10n = await AppLocalizations.delegate.load(const Locale('en'));
    });

    test('identifier accepts email and phone, rejects junk', () {
      expect(AuthValidators.identifier('selam@example.com', l10n), isNull);
      expect(AuthValidators.identifier('+251 911 234 567', l10n), isNull);
      expect(
        AuthValidators.identifier('', l10n),
        l10n.validationIdentifierRequired,
      );
      expect(
        AuthValidators.identifier('not-an-email', l10n),
        l10n.validationIdentifierInvalid,
      );
    });

    test('password requires 8 or more characters', () {
      expect(AuthValidators.password('12345678', l10n), isNull);
      expect(
        AuthValidators.password('', l10n),
        l10n.validationPasswordRequired,
      );
      expect(
        AuthValidators.password('1234567', l10n),
        l10n.validationPasswordMin,
      );
    });

    test('username and full name rules', () {
      expect(AuthValidators.username('abebe_addis', l10n), isNull);
      expect(
        AuthValidators.username('ab', l10n),
        l10n.validationUsernameInvalid,
      );
      expect(AuthValidators.fullName('Abebe Bikila', l10n), isNull);
      expect(
        AuthValidators.fullName(' ', l10n),
        l10n.validationFullNameRequired,
      );
    });

    test('age gate rejects users under 13 and accepts 13 exactly', () {
      final now = DateTime(2026, 12, 16);
      expect(
        AuthValidators.dateOfBirth(
          DateTime(2013, 12, 16),
          l10n,
          now: now,
        ),
        isNull,
      );
      expect(
        AuthValidators.dateOfBirth(
          DateTime(2013, 12, 17),
          l10n,
          now: now,
        ),
        l10n.validationDobTooYoung,
      );
      expect(
        AuthValidators.dateOfBirth(null, l10n, now: now),
        l10n.validationDobRequired,
      );
    });
  });

  group('Splash, onboarding, welcome navigation', () {
    testWidgets('splash goes to onboarding, then welcome', (tester) async {
      _setPhoneViewport(tester);
      await tester.pumpWidget(
        _app(api: FakeAuthApi(), store: InMemoryTokenStore()),
      );

      expect(find.text('Preparing your space...'), findsOneWidget);
      expect(find.byType(LinearProgressIndicator), findsOneWidget);

      await _startAndPassSplash(tester);
      expect(
        find.text('Share a Lemon, Spark a Connection'),
        findsOneWidget,
      );

      await _skipOnboarding(tester);
      expect(find.text('Welcome to LEMONLINK'), findsOneWidget);
    });

    testWidgets('onboarding advances through three slides', (tester) async {
      _setPhoneViewport(tester);
      await tester.pumpWidget(
        _app(api: FakeAuthApi(), store: InMemoryTokenStore()),
      );
      await _startAndPassSplash(tester);

      expect(find.text('Tender Inspired · 1 of 3'), findsOneWidget);

      await _tapButton(tester, 'Continue');
      await tester.pumpAndSettle();
      expect(find.text('Connect with your community'), findsOneWidget);

      await _tapButton(tester, 'Continue');
      await tester.pumpAndSettle();
      expect(find.text('Share, chat, and celebrate'), findsOneWidget);

      await _tapButton(tester, 'Get Started');
      await tester.pumpAndSettle();
      expect(find.text('Welcome to LEMONLINK'), findsOneWidget);
    });

    testWidgets('welcome opens login and register screens', (tester) async {
      _setPhoneViewport(tester);
      await tester.pumpWidget(
        _app(api: FakeAuthApi(), store: InMemoryTokenStore()),
      );
      await _startAndPassSplash(tester);
      await _skipOnboarding(tester);

      await _tapButton(tester, 'Create account');
      await tester.pumpAndSettle();
      expect(find.text('Join LEMONLINK'), findsOneWidget);

      await tester.tap(find.text('Log In').last);
      await tester.pumpAndSettle();
      expect(find.text('Welcome back'), findsOneWidget);
    });
  });

  group('Login screen with the real API', () {
    testWidgets('shows validation errors for empty and invalid input',
        (tester) async {
      _setPhoneViewport(tester);
      await tester.pumpWidget(
        _app(api: FakeAuthApi(), store: InMemoryTokenStore()),
      );
      await _openLogin(tester);

      await _tapButton(tester, 'Log In');
      await tester.pumpAndSettle();
      expect(find.text('Enter your email or phone number.'), findsOneWidget);
      expect(find.text('Enter your password.'), findsOneWidget);

      await _fillLogin(
        tester,
        identifier: 'not-an-email',
        password: '123',
      );
      await _tapButton(tester, 'Log In');
      await tester.pumpAndSettle();
      expect(
        find.text('Enter a valid email or phone number.'),
        findsOneWidget,
      );
      expect(find.text('Use at least 8 characters.'), findsOneWidget);
    });

    testWidgets('shows loading and API error for wrong credentials',
        (tester) async {
      _setPhoneViewport(tester);
      final store = InMemoryTokenStore();
      await tester.pumpWidget(
        _app(
          api: FakeAuthApi(delay: const Duration(milliseconds: 200)),
          store: store,
        ),
      );
      await _openLogin(tester);

      await _fillLogin(
        tester,
        identifier: 'selam@example.com',
        password: 'wrongpass',
      );
      await _tapButton(tester, 'Log In');
      await tester.pump(const Duration(milliseconds: 20));
      expect(find.byType(CircularProgressIndicator), findsOneWidget);

      await tester.pump(const Duration(milliseconds: 250));
      await tester.pumpAndSettle();
      expect(
        find.text('Email, phone, or password is not correct.'),
        findsOneWidget,
      );
      expect(find.text('Welcome back'), findsOneWidget);
      expect(store.tokens, isNull);
    });

    testWidgets('successful login opens home and stores tokens',
        (tester) async {
      _setPhoneViewport(tester);
      final store = InMemoryTokenStore();
      final api = FakeAuthApi();
      await tester.pumpWidget(_app(api: api, store: store));
      await _openLogin(tester);

      await _fillLogin(
        tester,
        identifier: 'selam@example.com',
        password: 'lemonlink123',
      );
      await _tapButton(tester, 'Log In');
      await tester.pumpAndSettle();

      expect(find.text('Welcome, selam'), findsOneWidget);
      expect(find.byType(AppBottomNavigation), findsOneWidget);
      expect(store.tokens, isNotNull);
    });

    testWidgets('saved session is restored from the token store',
        (tester) async {
      _setPhoneViewport(tester);
      final api = FakeAuthApi();
      final session = await api.login(
        identifier: 'selam@example.com',
        password: 'lemonlink123',
      );
      final store = InMemoryTokenStore()..tokens = session.tokens;

      await tester.pumpWidget(_app(api: api, store: store));
      await _startAndPassSplash(tester);

      expect(find.text('Welcome, selam'), findsOneWidget);
      expect(find.byType(AppBottomNavigation), findsOneWidget);
    });

    testWidgets('logout revokes the session and returns to login',
        (tester) async {
      _setPhoneViewport(tester);
      final store = InMemoryTokenStore();
      final api = FakeAuthApi();
      await tester.pumpWidget(_app(api: api, store: store));
      await _openLogin(tester);
      await _fillLogin(
        tester,
        identifier: 'selam@example.com',
        password: 'lemonlink123',
      );
      await _tapButton(tester, 'Log In');
      await tester.pumpAndSettle();
      expect(find.text('Welcome, selam'), findsOneWidget);

      await tester.tap(find.byTooltip('Log out'));
      await tester.pumpAndSettle();

      expect(find.text('Welcome back'), findsOneWidget);
      expect(store.tokens, isNull);
      expect(api.logoutCalls, hasLength(1));
    });

    testWidgets('protected route redirects signed-out users to login',
        (tester) async {
      _setPhoneViewport(tester);
      final container = ProviderContainer(
        overrides: [
          authApiProvider.overrideWithValue(FakeAuthApi()),
          tokenStoreProvider.overrideWithValue(InMemoryTokenStore()),
          localeProvider.overrideWith((ref) => null),
          themeModeProvider.overrideWith((ref) => ThemeMode.dark),
        ],
      );
      addTearDown(container.dispose);
      final GoRouter router = container.read(appRouterProvider);
      router.go('/home');

      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: container,
          child: const LemonLinkApp(),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('Welcome back'), findsOneWidget);
      expect(find.text('Home'), findsNothing);
    });
  });

  group('Create account flow with the real API', () {
    Future<void> fillRegisterForm(WidgetTester tester) async {
      final fields = find.byType(TextFormField);
      await tester.enterText(fields.at(0), 'Abebe Bikila');
      await tester.enterText(fields.at(1), 'abebe_new');
      await tester.enterText(fields.at(2), 'abebe@example.com');
      await tester.enterText(fields.at(3), 'lemonlink123');

      await tester.ensureVisible(fields.at(4));
      await tester.tap(fields.at(4));
      await tester.pumpAndSettle();
      await tester.tap(find.text('OK'));
      await tester.pumpAndSettle();

      await tester.tap(find.text(
        "I confirm I am 13+ and agree to LEMONLINK's Terms of Service and Privacy Policy.",
      ));
      await tester.pump();
    }

    testWidgets('shows validation errors for an empty form', (tester) async {
      _setPhoneViewport(tester);
      await tester.pumpWidget(
        _app(api: FakeAuthApi(), store: InMemoryTokenStore()),
      );
      await _openRegister(tester);

      await _tapButton(tester, 'Create Account');
      await tester.pumpAndSettle();

      expect(find.text('Enter your full name.'), findsOneWidget);
      expect(find.text('Choose a username.'), findsOneWidget);
      expect(find.text('Enter your email or phone number.'), findsOneWidget);
      expect(find.text('Enter your password.'), findsOneWidget);
      expect(find.text('Select your date of birth.'), findsOneWidget);
      expect(
        find.text('Confirm you are 13+ and accept the terms.'),
        findsOneWidget,
      );
    });

    testWidgets('shows field rules for invalid username, email, and password',
        (tester) async {
      _setPhoneViewport(tester);
      await tester.pumpWidget(
        _app(api: FakeAuthApi(), store: InMemoryTokenStore()),
      );
      await _openRegister(tester);

      final fields = find.byType(TextFormField);
      await tester.enterText(fields.at(0), 'A');
      await tester.enterText(fields.at(1), 'ab');
      await tester.enterText(fields.at(2), 'bad-email');
      await tester.enterText(fields.at(3), 'short');

      await _tapButton(tester, 'Create Account');
      await tester.pumpAndSettle();

      expect(find.text('Name must be at least 2 characters.'), findsOneWidget);
      expect(
        find.text('Use 3-20 letters, numbers, or underscores.'),
        findsOneWidget,
      );
      expect(
        find.text('Enter a valid email or phone number.'),
        findsOneWidget,
      );
      expect(find.text('Use at least 8 characters.'), findsOneWidget);
    });

    testWidgets('register, profile setup, then home', (tester) async {
      _setPhoneViewport(tester);
      final store = InMemoryTokenStore();
      await tester.pumpWidget(
        _app(api: FakeAuthApi(), store: store),
      );
      await _openRegister(tester);
      await fillRegisterForm(tester);

      await _tapButton(tester, 'Create Account');
      await tester.pumpAndSettle();

      // Account verification is not implemented (SRS decision pending), so
      // registration opens profile setup directly.
      expect(find.text('Set up your profile'), findsOneWidget);
      expect(store.tokens, isNotNull);
      final profileFields = find.byType(TextFormField);
      expect(
        tester.widget<TextFormField>(profileFields.at(0)).controller?.text,
        'Abebe Bikila',
      );

      await tester.enterText(profileFields.at(0), '');
      await _tapButton(tester, 'Complete setup');
      await tester.pumpAndSettle();
      expect(find.text('Enter a display name.'), findsOneWidget);

      await tester.enterText(profileFields.at(0), 'Abebe B.');
      await _tapButton(tester, 'Complete setup');
      await tester.pumpAndSettle();

      expect(find.text('Welcome, Abebe B.'), findsOneWidget);
      expect(find.byType(AppBottomNavigation), findsOneWidget);
    });

    testWidgets('shows account-exists error from the API', (tester) async {
      _setPhoneViewport(tester);
      await tester.pumpWidget(
        _app(api: FakeAuthApi(), store: InMemoryTokenStore()),
      );
      await _openRegister(tester);
      await fillRegisterForm(tester);
      // "abebe_addis" is already taken in the fake API.
      final fields = find.byType(TextFormField);
      await tester.enterText(fields.at(1), 'abebe_addis');

      await _tapButton(tester, 'Create Account');
      await tester.pumpAndSettle();

      expect(
        find.text(
          'An account with these details already exists. Log in or try different details.',
        ),
        findsOneWidget,
      );
      expect(find.text('Join LEMONLINK'), findsOneWidget);
    });

    testWidgets('shows the age-restriction error from the API', (tester) async {
      _setPhoneViewport(tester);
      final api = FakeAuthApi()..nextRegisterError = AuthError.ageRestricted;
      await tester.pumpWidget(
        _app(api: api, store: InMemoryTokenStore()),
      );
      await _openRegister(tester);
      await fillRegisterForm(tester);

      await _tapButton(tester, 'Create Account');
      await tester.pumpAndSettle();

      expect(
        find.text('You must be at least 13 years old to use LEMONLINK.'),
        findsOneWidget,
      );
    });

    testWidgets('profile setup refreshes an expired access token once',
        (tester) async {
      _setPhoneViewport(tester);
      final api = FakeAuthApi();
      final store = InMemoryTokenStore();
      await tester.pumpWidget(_app(api: api, store: store));
      await _openRegister(tester);
      await fillRegisterForm(tester);
      await _tapButton(tester, 'Create Account');
      await tester.pumpAndSettle();

      api.expireAccessBeforeUpdate = true;
      await _tapButton(tester, 'Complete setup');
      await tester.pumpAndSettle();

      expect(find.text('Welcome, Abebe Bikila'), findsOneWidget);
      expect(store.tokens?.accessToken, isNot('access-1'));
    });
  });

  group('Localization and themes', () {
    testWidgets('language pill switches login screen to Amharic and back',
        (tester) async {
      _setPhoneViewport(tester);
      await tester.pumpWidget(
        _app(api: FakeAuthApi(), store: InMemoryTokenStore()),
      );
      await _openLogin(tester);

      expect(find.text('Welcome back'), findsOneWidget);
      expect(find.text('አማ'), findsOneWidget);

      await tester.tap(find.text('አማ'));
      await tester.pumpAndSettle();

      expect(find.text('እንኳን በደህና መጡ'), findsWidgets);
      expect(find.widgetWithText(AppButton, 'ግባ'), findsOneWidget);
      expect(find.text('EN'), findsOneWidget);

      await tester.tap(find.text('EN'));
      await tester.pumpAndSettle();
      expect(find.text('Welcome back'), findsOneWidget);
    });

    testWidgets('login screen renders in the light theme', (tester) async {
      _setPhoneViewport(tester);
      await tester.pumpWidget(
        _app(
          api: FakeAuthApi(),
          store: InMemoryTokenStore(),
          themeMode: ThemeMode.light,
        ),
      );
      await _openLogin(tester);

      final context = tester.element(find.text('Welcome back'));
      expect(Theme.of(context).brightness, Brightness.light);
      expect(
        Theme.of(context).colorScheme.primary,
        AppTheme.light.colorScheme.primary,
      );
      expect(find.text('Welcome back'), findsOneWidget);
    });
  });
}
