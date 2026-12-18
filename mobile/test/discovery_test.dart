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
import 'package:lemonlink/features/discovery/application/discovery_api.dart';
import 'package:lemonlink/features/discovery/application/discovery_controller.dart';
import 'package:lemonlink/features/discovery/application/discovery_models.dart';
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
  displayName: 'Selam',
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

class FakeDiscoveryApi implements DiscoveryApi {
  FakeDiscoveryApi({this.results = const [], this.qr});

  List<DiscoveryProfile> results;
  MyQrCode? qr;
  String? lastQuery;
  int searchCalls = 0;

  @override
  Future<List<DiscoveryProfile>> search(
    String accessToken, {
    String? query,
    String? username,
    String? displayName,
    int limit = 20,
  }) async {
    searchCalls += 1;
    lastQuery = query;
    return results;
  }

  @override
  Future<MyQrCode> getMyQrCode(String accessToken) async {
    return qr ??
        const MyQrCode(
          payload: 'lemonlink://profile/selam',
          username: 'selam',
          profileUrl: '/profiles/selam',
        );
  }
}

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
      throw const AuthApiException(AuthError.notFound, code: 'PROFILE_NOT_FOUND');
}

class _NoopImagePicker implements ProfileImagePicker {
  @override
  Future<PickedProfileImage?> pickImage() async => null;
}

Widget _app({
  required FakeDiscoveryApi discoveryApi,
  ThemeMode themeMode = ThemeMode.dark,
}) {
  return ProviderScope(
    overrides: [
      authApiProvider.overrideWithValue(TestAuthApi()),
      tokenStoreProvider.overrideWithValue(
        TestTokenStore(
          const AuthTokens(accessToken: 'access-1', refreshToken: 'refresh-1'),
        ),
      ),
      discoveryApiProvider.overrideWithValue(discoveryApi),
      profileApiProvider.overrideWithValue(_StaticProfileApi()),
      profileImagePickerProvider.overrideWithValue(_NoopImagePicker()),
      localeProvider.overrideWith((ref) => null),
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

Future<void> _openDiscoverTab(WidgetTester tester) async {
  await tester.pump(const Duration(milliseconds: 1700));
  await tester.pumpAndSettle();
  await tester.tap(find.text('Discover'));
  await tester.pumpAndSettle();
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('QR payload parsing', () {
    test('accepts the backend payload', () {
      final result = parseQrPayload('lemonlink://profile/dawit_kebede');
      expect(result.isValid, isTrue);
      expect(result.username, 'dawit_kebede');
    });

    test('accepts a profile web URL', () {
      final result = parseQrPayload('https://lemonlink.app/profile/selam');
      expect(result.isValid, isTrue);
      expect(result.username, 'selam');
    });

    test('accepts a bare username', () {
      final result = parseQrPayload('mekdes_alemu');
      expect(result.isValid, isTrue);
      expect(result.username, 'mekdes_alemu');
    });

    test('rejects invalid or unrelated payloads', () {
      expect(parseQrPayload(null).isValid, isFalse);
      expect(parseQrPayload('').isValid, isFalse);
      expect(parseQrPayload('https://example.com').isValid, isFalse);
      expect(parseQrPayload('lemonlink://profile/ab').isValid, isFalse);
      expect(parseQrPayload('not a username with spaces').isValid, isFalse);
    });
  });

  group('Discover People screen', () {
    testWidgets('searches and shows permitted profile results', (tester) async {
      _setPhoneViewport(tester);
      final api = FakeDiscoveryApi(
        results: const [
          DiscoveryProfile(
            id: 'user-dawit',
            username: 'dawit_kebede',
            displayName: 'Dawit Kebede',
            bio: 'Coffee and community.',
          ),
        ],
      );
      await tester.pumpWidget(_app(discoveryApi: api));
      await _openDiscoverTab(tester);

      await tester.enterText(find.byType(TextFormField), 'dawit');
      await tester.tap(find.widgetWithText(AppButton, 'Search'));
      await tester.pumpAndSettle();

      expect(api.searchCalls, 1);
      expect(api.lastQuery, 'dawit');
      expect(find.text('Dawit Kebede'), findsOneWidget);
      expect(find.text('@dawit_kebede'), findsOneWidget);
      expect(find.text('Coffee and community.'), findsOneWidget);
    });

    testWidgets('shows an empty state when nothing matches', (tester) async {
      _setPhoneViewport(tester);
      final api = FakeDiscoveryApi(results: const []);
      await tester.pumpWidget(_app(discoveryApi: api));
      await _openDiscoverTab(tester);

      await tester.enterText(find.byType(TextFormField), 'nobody');
      await tester.tap(find.widgetWithText(AppButton, 'Search'));
      await tester.pumpAndSettle();

      expect(find.text('No users found.'), findsOneWidget);
    });

    testWidgets('shows the initial search prompt before a query', (tester) async {
      _setPhoneViewport(tester);
      final api = FakeDiscoveryApi();
      await tester.pumpWidget(_app(discoveryApi: api));
      await _openDiscoverTab(tester);

      expect(find.text('Search by username or display name.'), findsOneWidget);
      expect(api.searchCalls, 0);
    });
  });

  group('Protected discovery routes', () {
    testWidgets('signed-out users are redirected from QR routes to login',
        (tester) async {
      _setPhoneViewport(tester);
      final container = ProviderContainer(
        overrides: [
          authApiProvider.overrideWithValue(TestAuthApi()),
          tokenStoreProvider.overrideWithValue(TestTokenStore()),
          discoveryApiProvider.overrideWithValue(FakeDiscoveryApi()),
          profileApiProvider.overrideWithValue(_StaticProfileApi()),
          profileImagePickerProvider.overrideWithValue(_NoopImagePicker()),
          localeProvider.overrideWith((ref) => null),
          themeModeProvider.overrideWith((ref) => ThemeMode.dark),
        ],
      );
      addTearDown(container.dispose);
      final GoRouter router = container.read(appRouterProvider);
      router.go('/discover/qr');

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
