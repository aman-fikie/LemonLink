import 'dart:convert';
import 'dart:io';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lemonlink/app.dart';
import 'package:lemonlink/core/localization/locale_provider.dart';
import 'package:lemonlink/core/preferences/app_preferences.dart';
import 'package:lemonlink/core/theme/app_theme.dart';
import 'package:lemonlink/core/theme/theme_mode_provider.dart';
import 'package:lemonlink/features/auth/application/auth_api.dart';
import 'package:lemonlink/features/auth/application/auth_controller.dart';
import 'package:lemonlink/features/auth/application/auth_models.dart';
import 'package:lemonlink/features/auth/application/token_store.dart';
import 'package:lemonlink/features/messaging/application/calls_error_text.dart';
import 'package:lemonlink/features/profile/application/profile_api.dart';
import 'package:lemonlink/features/profile/application/profile_controller.dart';
import 'package:lemonlink/features/profile/application/profile_image_picker.dart';
import 'package:lemonlink/features/profile/application/profile_models.dart';
import 'package:lemonlink/features/settings/settings_screen.dart';
import 'package:lemonlink/l10n/generated/app_localizations.dart';

class _MemoryTokenStore implements TokenStore {
  _MemoryTokenStore(this.tokens);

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
  username: 'selam_tadesse',
  displayName: 'Selam Tadesse',
  email: 'selam@example.com',
);

class _FakeAuthApi implements AuthApi {
  AuthSession _session() => const AuthSession(
        user: _user,
        tokens: AuthTokens(accessToken: 'access-1', refreshToken: 'refresh-1'),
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
  Future<AuthUser> getMe(String accessToken) async => _user;

  @override
  Future<AuthUser> updateMe(
    String accessToken, {
    String? displayName,
    String? bio,
    String? locale,
  }) async =>
      _user;
}

class _FakeProfileApi implements ProfileApi {
  static const _profile = MyProfile(
    id: 'user-selam',
    username: 'selam_tadesse',
    displayName: 'Selam Tadesse',
    bio: 'Coffee and culture.',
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
  ) =>
      throw UnimplementedError();
}

class _NoopImagePicker implements ProfileImagePicker {
  @override
  Future<PickedProfileImage?> pickImage() async => null;
}

Future<ProviderContainer> _pumpApp(
  WidgetTester tester, {
  required AppPreferences preferences,
  AppPreferenceValues saved = const AppPreferenceValues(),
}) async {
  final container = ProviderContainer(
    overrides: [
      authApiProvider.overrideWithValue(_FakeAuthApi()),
      tokenStoreProvider.overrideWithValue(
        _MemoryTokenStore(
          const AuthTokens(accessToken: 'access-1', refreshToken: 'refresh-1'),
        ),
      ),
      profileApiProvider.overrideWithValue(_FakeProfileApi()),
      profileImagePickerProvider.overrideWithValue(_NoopImagePicker()),
      appPreferencesProvider.overrideWithValue(preferences),
      localeProvider.overrideWith((ref) => saved.locale),
      themeModeProvider.overrideWith((ref) => saved.themeMode),
    ],
  );
  addTearDown(container.dispose);
  await tester.pumpWidget(
    UncontrolledProviderScope(
      container: container,
      child: const LemonLinkApp(),
    ),
  );
  await tester.pump(const Duration(milliseconds: 1700));
  await tester.pumpAndSettle();
  return container;
}

Future<void> _openSettingsFromProfile(WidgetTester tester) async {
  await tester.tap(find.byIcon(Icons.person_outline_rounded));
  await tester.pumpAndSettle();
  final settings = find.text('Settings');
  expect(settings, findsOneWidget);
  await tester.ensureVisible(settings);
  await tester.pumpAndSettle();
  await tester.tap(settings);
  await tester.pumpAndSettle();
}

Widget _directSettingsApp({required Locale locale}) {
  return ProviderScope(
    child: MaterialApp(
      theme: AppTheme.dark,
      locale: locale,
      localizationsDelegates: AppLocalizations.localizationsDelegates,
      supportedLocales: AppLocalizations.supportedLocales,
      home: const SettingsScreen(),
    ),
  );
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() {
    FlutterSecureStorage.setMockInitialValues({});
  });

  group('Localization resources', () {
    test('English and Amharic ARB files have matching non-empty keys', () {
      final en = jsonDecode(
        File('lib/l10n/app_en.arb').readAsStringSync(),
      ) as Map<String, dynamic>;
      final am = jsonDecode(
        File('lib/l10n/app_am.arb').readAsStringSync(),
      ) as Map<String, dynamic>;
      final enKeys = en.keys.where((key) => !key.startsWith('@')).toSet();
      final amKeys = am.keys.where((key) => !key.startsWith('@')).toSet();

      expect(amKeys, enKeys);
      for (final key in enKeys) {
        expect((en[key] as String).trim(), isNotEmpty, reason: 'en:$key');
        expect((am[key] as String).trim(), isNotEmpty, reason: 'am:$key');
      }
    });

    test('plurals and settings strings work in both languages', () async {
      final en = await AppLocalizations.delegate.load(const Locale('en'));
      final am = await AppLocalizations.delegate.load(const Locale('am'));

      expect(en.memberCount(1), '1 member');
      expect(en.memberCount(2), '2 members');
      expect(am.memberCount(1), '1 አባል');
      expect(am.memberCount(3), '3 አባላት');
      expect(en.settingsTitle, 'Settings');
      expect(am.settingsTitle, 'ቅንብሮች');
      expect(en.audioCallButton, 'Audio call');
      expect(am.videoCallButton, 'የቪዲዮ ጥሪ');
    });

    test('call errors use localized text for backend codes', () async {
      final en = await AppLocalizations.delegate.load(const Locale('en'));
      final am = await AppLocalizations.delegate.load(const Locale('am'));

      expect(
        callErrorMessage(
          en,
          const AuthApiException(AuthError.unknown, code: 'CALL_BUSY'),
        ),
        'The other person is busy.',
      );
      expect(
        callErrorMessage(
          am,
          const AuthApiException(AuthError.unknown, code: 'CALL_BUSY'),
        ),
        am.callBusy,
      );
      expect(
        callErrorMessage(
          en,
          const AuthApiException(AuthError.unknown, code: 'CALL_BLOCKED'),
        ),
        'Calls are not available because of a block.',
      );
      expect(
        callErrorMessage(
          en,
          const AuthApiException(AuthError.unknown, code: 'CALL_INVALID_STATE'),
        ),
        'This call has already ended.',
      );
    });
  });

  group('Settings and preferences', () {
    testWidgets('switches language and theme, persists, and restores choices',
        (tester) async {
      tester.view.physicalSize = const Size(430, 950);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      final preferences = SecureAppPreferences();
      await _pumpApp(tester, preferences: preferences);
      await _openSettingsFromProfile(tester);

      expect(find.text('Language'), findsOneWidget);
      expect(find.text('Appearance'), findsOneWidget);

      await tester.tap(find.text('አማርኛ'));
      await tester.pumpAndSettle();
      expect(find.text('ቅንብሮች'), findsOneWidget);
      expect(find.text('ቋንቋ'), findsOneWidget);

      await tester.tap(find.text('English'));
      await tester.pumpAndSettle();
      expect(find.text('Settings'), findsOneWidget);

      await tester.tap(find.text('አማርኛ'));
      await tester.pumpAndSettle();
      expect(find.text('ቅንብሮች'), findsOneWidget);

      await tester.tap(find.text('ብርሃን'));
      await tester.pumpAndSettle();
      final context = tester.element(find.text('ቅንብሮች'));
      expect(Theme.of(context).brightness, Brightness.light);
      expect(Localizations.localeOf(context).languageCode, 'am');

      await tester.pumpAndSettle();
      final stored = await tester.runAsync(preferences.load);
      expect(stored, isNotNull);
      expect(stored!.locale?.languageCode, 'am');
      expect(stored.themeMode, ThemeMode.light);

      final saved = await tester.runAsync(preferences.load);
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pumpAndSettle();
      await _pumpApp(
        tester,
        preferences: preferences,
        saved: saved!,
      );
      final restoredContext = tester.element(
        find.byIcon(Icons.person_outline_rounded),
      );
      expect(Localizations.localeOf(restoredContext).languageCode, 'am');
      expect(Theme.of(restoredContext).brightness, Brightness.light);
    });

    testWidgets('settings screen fits narrow phones in both languages',
        (tester) async {
      tester.view.physicalSize = const Size(320, 640);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      for (final locale in const [Locale('en'), Locale('am')]) {
        await tester.pumpWidget(_directSettingsApp(locale: locale));
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
        final context = tester.element(find.byType(SettingsScreen));
        expect(Directionality.of(context), TextDirection.ltr);
        expect(
          find.text(
            locale.languageCode == 'am' ? 'ቅንብሮች' : 'Settings',
          ),
          findsOneWidget,
        );
      }
    });

    testWidgets('SettingsScreen remains accessible in light theme',
        (tester) async {
      tester.view.physicalSize = const Size(430, 950);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      await tester.pumpWidget(
        ProviderScope(
          child: MaterialApp(
            theme: AppTheme.light,
            locale: const Locale('en'),
            localizationsDelegates: AppLocalizations.localizationsDelegates,
            supportedLocales: AppLocalizations.supportedLocales,
            home: const SettingsScreen(),
          ),
        ),
      );
      await tester.pumpAndSettle();

      final context = tester.element(find.text('Settings'));
      expect(Theme.of(context).brightness, Brightness.light);
      expect(find.text('Dark'), findsOneWidget);
      expect(find.text('Light'), findsOneWidget);
      expect(find.text('System'), findsOneWidget);
    });
  });
}
