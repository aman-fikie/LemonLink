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
import 'package:lemonlink/features/moderation/application/moderation_api.dart';
import 'package:lemonlink/features/moderation/application/moderation_controller.dart';
import 'package:lemonlink/features/moderation/application/moderation_models.dart';
import 'package:lemonlink/features/profile/application/profile_api.dart';
import 'package:lemonlink/features/profile/application/profile_controller.dart';
import 'package:lemonlink/features/profile/application/profile_image_picker.dart';
import 'package:lemonlink/features/profile/application/profile_models.dart';

class _TestTokenStore implements TokenStore {
  _TestTokenStore([this.tokens]);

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

class _TestAuthApi implements AuthApi {
  _TestAuthApi({this.user = _user});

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
  }) async =>
      user;
}

class _StaticProfileApi implements ProfileApi {
  static const _profile = MyProfile(
    id: 'user-selam',
    username: 'selam_tadesse',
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

const _user = AuthUser(
  id: 'user-selam',
  username: 'selam_tadesse',
  displayName: 'Selam Tadesse',
  email: 'selam@example.com',
);

const _moderator = AuthUser(
  id: 'user-moderator',
  username: 'mod_selam',
  displayName: 'Selam Moderator',
  email: 'mod@example.com',
  role: 'moderator',
);

ModerationReport _report({
  String id = 'report-1',
  String reporterId = 'user-hana',
  String reporterName = 'Hana Girma',
  String reporterUsername = 'hana_girma',
  ReportTargetType targetType = ReportTargetType.post,
  String targetId = 'post-1',
  ReportReason reason = ReportReason.spam,
  String? details = 'Repeated spam posts.',
  ReportStatus status = ReportStatus.open,
  List<ModerationHistoryItem> history = const [],
}) {
  return ModerationReport(
    id: id,
    reporter: ModerationUser(
      id: reporterId,
      username: reporterUsername,
      displayName: reporterName,
    ),
    targetType: targetType,
    targetId: targetId,
    reason: reason,
    details: details,
    status: status,
    createdAt: '2026-12-18T10:00:00.000Z',
    history: history,
  );
}

BlockedUser _blockedUser({
  String id = 'user-dawit',
  String username = 'dawit_kebede',
  String displayName = 'Dawit Kebede',
}) {
  return BlockedUser(
    id: id,
    username: username,
    displayName: displayName,
    blockedAt: '2026-12-18T10:00:00.000Z',
  );
}

class FakeModerationApi implements ModerationApi {
  FakeModerationApi({
    List<BlockedUser>? blocked,
    List<ModerationReport>? reports,
  })  : blocked = [...?blocked],
        reports = [...?reports];

  List<BlockedUser> blocked;
  List<ModerationReport> reports;
  final List<String> calls = [];
  Map<String, Object?>? lastSubmit;
  Map<String, Object?>? lastUpdate;
  Object? submitError;
  Object? updateError;

  @override
  Future<BlockedUserPage> getBlockedUsers(
    String accessToken, {
    String? cursor,
    int limit = 20,
  }) async {
    calls.add('getBlockedUsers');
    return BlockedUserPage(items: blocked, nextCursor: null);
  }

  @override
  Future<void> blockUser(String accessToken, String userId) async {
    calls.add('blockUser:$userId');
    blocked.removeWhere((item) => item.id == userId);
  }

  @override
  Future<void> unblockUser(String accessToken, String userId) async {
    calls.add('unblockUser:$userId');
    blocked.removeWhere((item) => item.id == userId);
  }

  @override
  Future<ModerationReport> submitReport(
    String accessToken, {
    required ReportTargetType targetType,
    required String targetId,
    required ReportReason reason,
    String? details,
  }) async {
    calls.add('submitReport:${targetType.wire}:$targetId');
    lastSubmit = {
      'targetType': targetType,
      'targetId': targetId,
      'reason': reason,
      'details': details,
    };
    final error = submitError;
    if (error != null) {
      throw error;
    }
    return _report(
      targetType: targetType,
      targetId: targetId,
      reason: reason,
      details: details,
    );
  }

  @override
  Future<ModerationReportPage> getMyReports(
    String accessToken, {
    ReportStatus? status,
    ReportTargetType? targetType,
    String? cursor,
    int limit = 20,
  }) async {
    calls.add('getMyReports');
    final items = reports.where((report) {
      if (status != null && report.status != status) return false;
      if (targetType != null && report.targetType != targetType) return false;
      return true;
    }).toList();
    return ModerationReportPage(items: items, nextCursor: null);
  }

  @override
  Future<ModerationReport> getMyReport(
    String accessToken,
    String reportId,
  ) async {
    calls.add('getMyReport:$reportId');
    return reports.firstWhere((report) => report.id == reportId);
  }

  @override
  Future<ModerationReportPage> getModerationReports(
    String accessToken, {
    ReportStatus? status,
    ReportTargetType? targetType,
    String? cursor,
    int limit = 20,
  }) async {
    calls.add('getModerationReports:${status?.wire ?? ''}');
    final items = reports.where((report) {
      if (status != null && report.status != status) return false;
      if (targetType != null && report.targetType != targetType) return false;
      return true;
    }).toList();
    return ModerationReportPage(items: items, nextCursor: null);
  }

  @override
  Future<ModerationReport> getModerationReport(
    String accessToken,
    String reportId,
  ) async {
    calls.add('getModerationReport:$reportId');
    return reports.firstWhere((report) => report.id == reportId);
  }

  @override
  Future<ModerationReport> updateReport(
    String accessToken,
    String reportId, {
    ReportStatus? status,
    ModerationAction? action,
    String? note,
  }) async {
    calls.add('updateReport:$reportId');
    lastUpdate = {
      'status': status,
      'action': action,
      'note': note,
    };
    final error = updateError;
    if (error != null) {
      throw error;
    }
    final index = reports.indexWhere((report) => report.id == reportId);
    final current = reports[index];
    final newStatus = status ?? current.status;
    final historyItem = ModerationHistoryItem(
      id: 'history-${current.history.length + 1}',
      action: action == ModerationAction.removeContent
          ? 'content_removed'
          : action == ModerationAction.suspendUser
              ? 'user_suspended'
              : 'report_status_changed',
      moderator: const ModerationUser(
        id: 'user-moderator',
        username: 'mod_selam',
        displayName: 'Selam Moderator',
      ),
      targetType: current.targetType,
      targetId: current.targetId,
      fromStatus: current.status,
      toStatus: newStatus,
      details: {
        if (note != null && note.trim().isNotEmpty) 'note': note.trim(),
      },
      createdAt: '2026-12-18T11:00:00.000Z',
    );
    final updated = ModerationReport(
      id: current.id,
      reporter: current.reporter,
      targetType: current.targetType,
      targetId: current.targetId,
      reason: current.reason,
      details: current.details,
      status: newStatus,
      reviewedBy: 'user-moderator',
      reviewedAt: '2026-12-18T11:00:00.000Z',
      createdAt: current.createdAt,
      history: [...current.history, historyItem],
    );
    reports[index] = updated;
    return updated;
  }
}

Widget _app({
  required FakeModerationApi api,
  AuthUser user = _user,
}) {
  return ProviderScope(
    overrides: [
      authApiProvider.overrideWithValue(_TestAuthApi(user: user)),
      tokenStoreProvider.overrideWithValue(
        _TestTokenStore(
          const AuthTokens(
            accessToken: 'access-1',
            refreshToken: 'refresh-1',
          ),
        ),
      ),
      moderationApiProvider.overrideWithValue(api),
      profileApiProvider.overrideWithValue(_StaticProfileApi()),
      profileImagePickerProvider.overrideWithValue(_NoopImagePicker()),
      localeProvider.overrideWith((ref) => null),
      themeModeProvider.overrideWith((ref) => ThemeMode.dark),
    ],
    child: const LemonLinkApp(),
  );
}

Future<GoRouter> _startApp(
  WidgetTester tester, {
  required FakeModerationApi api,
  AuthUser user = _user,
  String? goTo,
}) async {
  final container = ProviderContainer(
    overrides: [
      authApiProvider.overrideWithValue(_TestAuthApi(user: user)),
      tokenStoreProvider.overrideWithValue(
        _TestTokenStore(
          const AuthTokens(
            accessToken: 'access-1',
            refreshToken: 'refresh-1',
          ),
        ),
      ),
      moderationApiProvider.overrideWithValue(api),
      profileApiProvider.overrideWithValue(_StaticProfileApi()),
      profileImagePickerProvider.overrideWithValue(_NoopImagePicker()),
      localeProvider.overrideWith((ref) => null),
      themeModeProvider.overrideWith((ref) => ThemeMode.dark),
    ],
  );
  addTearDown(container.dispose);
  final router = container.read(appRouterProvider);
  await tester.pumpWidget(
    UncontrolledProviderScope(
      container: container,
      child: const LemonLinkApp(),
    ),
  );
  await tester.pump(const Duration(milliseconds: 1700));
  await tester.pumpAndSettle();
  if (goTo != null) {
    router.go(goTo);
    await tester.pumpAndSettle();
  }
  return router;
}

void _setPhoneViewport(WidgetTester tester) {
  tester.view.physicalSize = const Size(430, 950);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('Reporting', () {
    testWidgets('submits a report with reason and details', (tester) async {
      _setPhoneViewport(tester);
      final api = FakeModerationApi();
      await _startApp(tester, api: api, goTo: '/report/post/post-1');

      expect(find.text('Report post'), findsOneWidget);
      await tester.tap(find.text('Spam'));
      await tester.pumpAndSettle();
      final details = find.byType(TextFormField);
      await tester.enterText(details, 'This keeps spamming the feed.');
      await tester.pumpAndSettle();

      final submit = find.widgetWithText(AppButton, 'Submit report');
      await tester.ensureVisible(submit);
      await tester.pumpAndSettle();
      await tester.tap(submit);
      await tester.pumpAndSettle();

      expect(api.calls, contains('submitReport:post:post-1'));
      expect(api.lastSubmit?['targetType'], ReportTargetType.post);
      expect(api.lastSubmit?['targetId'], 'post-1');
      expect(api.lastSubmit?['reason'], ReportReason.spam);
      expect(api.lastSubmit?['details'], 'This keeps spamming the feed.');
      expect(find.text('Report submitted. Thank you.'), findsOneWidget);
    });

    testWidgets('shows backend error feedback for an open duplicate report',
        (tester) async {
      _setPhoneViewport(tester);
      final api = FakeModerationApi()
        ..submitError = const AuthApiException(
          AuthError.unknown,
          code: 'REPORT_ALREADY_OPEN',
        );
      await _startApp(tester, api: api, goTo: '/report/user/user-dawit');

      final submit = find.widgetWithText(AppButton, 'Submit report');
      await tester.ensureVisible(submit);
      await tester.pumpAndSettle();
      await tester.tap(submit);
      await tester.pumpAndSettle();

      expect(
        find.text('This report is already open or closed.'),
        findsOneWidget,
      );
      expect(find.text('Report user'), findsOneWidget);
    });
  });

  group('Blocked users', () {
    testWidgets('lists blocked users and unblocks after confirmation',
        (tester) async {
      _setPhoneViewport(tester);
      final api = FakeModerationApi(blocked: [_blockedUser()]);
      await _startApp(tester, api: api, goTo: '/blocked-users');

      expect(find.text('Blocked users'), findsOneWidget);
      expect(find.text('Dawit Kebede'), findsOneWidget);
      expect(find.text('@dawit_kebede'), findsOneWidget);

      await tester.tap(find.text('Unblock'));
      await tester.pumpAndSettle();
      expect(find.text('Unblock Dawit Kebede?'), findsOneWidget);
      await tester.tap(find.text('Unblock').last);
      await tester.pumpAndSettle();

      expect(api.calls, contains('unblockUser:user-dawit'));
      expect(find.text('Dawit Kebede'), findsNothing);
      expect(find.text('No blocked users'), findsOneWidget);
    });

    testWidgets('shows an empty state when nobody is blocked', (tester) async {
      _setPhoneViewport(tester);
      final api = FakeModerationApi();
      await _startApp(tester, api: api, goTo: '/blocked-users');

      expect(find.text('No blocked users'), findsOneWidget);
      expect(
        find.text('People you block will appear here.'),
        findsOneWidget,
      );
    });
  });

  group('My reports', () {
    testWidgets('tracks report status and opens history details',
        (tester) async {
      _setPhoneViewport(tester);
      final api = FakeModerationApi(
        reports: [
          _report(
            status: ReportStatus.resolved,
            history: [
              const ModerationHistoryItem(
                id: 'history-1',
                action: 'content_removed',
                targetType: ReportTargetType.post,
                targetId: 'post-1',
                fromStatus: ReportStatus.open,
                toStatus: ReportStatus.resolved,
                details: {'note': 'Spam confirmed.'},
                createdAt: '2026-12-18T11:00:00.000Z',
              ),
            ],
          ),
        ],
      );
      await _startApp(tester, api: api, goTo: '/reports/mine');

      expect(find.text('My reports'), findsOneWidget);
      expect(find.text('Report post'), findsOneWidget);
      expect(find.text('Resolved'), findsOneWidget);
      expect(find.text('Spam'), findsOneWidget);

      await tester.tap(find.text('Report post'));
      await tester.pumpAndSettle();

      expect(api.calls, contains('getMyReport:report-1'));
      expect(find.text('Report details'), findsOneWidget);
      expect(find.text('Content removed'), findsOneWidget);
      expect(find.text('Note: Spam confirmed.'), findsOneWidget);
    });
  });

  group('Moderation', () {
    testWidgets('moderator resolves a report with content removal',
        (tester) async {
      _setPhoneViewport(tester);
      final api = FakeModerationApi(reports: [_report()]);
      await _startApp(
        tester,
        api: api,
        user: _moderator,
        goTo: '/moderation',
      );

      expect(find.text('Moderation'), findsOneWidget);
      expect(find.text('Reported by Hana Girma'), findsOneWidget);
      await tester.tap(find.text('Report post'));
      await tester.pumpAndSettle();

      expect(find.text('Report details'), findsOneWidget);
      expect(find.textContaining('Repeated spam posts.'), findsOneWidget);

      await tester.tap(find.text('Resolved'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Remove content'));
      await tester.pumpAndSettle();
      await tester.enterText(
        find.byType(TextFormField),
        'Spam confirmed.',
      );
      await tester.pumpAndSettle();

      final update = find.widgetWithText(AppButton, 'Update report');
      await tester.ensureVisible(update);
      await tester.pumpAndSettle();
      await tester.tap(update);
      await tester.pumpAndSettle();

      expect(api.calls, contains('updateReport:report-1'));
      expect(api.lastUpdate?['status'], ReportStatus.resolved);
      expect(api.lastUpdate?['action'], ModerationAction.removeContent);
      expect(api.lastUpdate?['note'], 'Spam confirmed.');
      expect(find.text('Report updated.'), findsOneWidget);
      expect(find.text('Content removed'), findsOneWidget);
      expect(find.text('This report is closed.'), findsOneWidget);
    });

    testWidgets('moderator actions show a backend error banner', (tester) async {
      _setPhoneViewport(tester);
      final api = FakeModerationApi(reports: [_report()])
        ..updateError = const AuthApiException(
          AuthError.unknown,
          code: 'MODERATION_ACTION_NOT_ALLOWED',
        );
      await _startApp(
        tester,
        api: api,
        user: _moderator,
        goTo: '/moderation/reports/report-1',
      );

      final update = find.widgetWithText(AppButton, 'Update report');
      await tester.ensureVisible(update);
      await tester.pumpAndSettle();
      await tester.tap(update);
      await tester.pumpAndSettle();

      expect(
        find.text('This action is not allowed for this report.'),
        findsOneWidget,
      );
      expect(find.text('Update report'), findsOneWidget);
    });

    testWidgets('profile shows safety entries but not moderation for users',
        (tester) async {
      _setPhoneViewport(tester);
      await tester.pumpWidget(_app(api: FakeModerationApi()));
      await tester.pump(const Duration(milliseconds: 1700));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Profile'));
      await tester.pumpAndSettle();

      expect(find.text('Blocked users'), findsOneWidget);
      expect(find.text('My reports'), findsOneWidget);
      expect(find.text('Moderation'), findsNothing);
    });

    testWidgets('profile shows the moderation entry for moderators',
        (tester) async {
      _setPhoneViewport(tester);
      await tester
          .pumpWidget(_app(api: FakeModerationApi(), user: _moderator));
      await tester.pump(const Duration(milliseconds: 1700));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Profile'));
      await tester.pumpAndSettle();

      expect(find.text('Moderation'), findsOneWidget);
    });

    testWidgets('signed-out users are redirected from moderation routes',
        (tester) async {
      _setPhoneViewport(tester);
      final container = ProviderContainer(
        overrides: [
          authApiProvider.overrideWithValue(_TestAuthApi()),
          tokenStoreProvider.overrideWithValue(_TestTokenStore()),
          moderationApiProvider.overrideWithValue(FakeModerationApi()),
          profileApiProvider.overrideWithValue(_StaticProfileApi()),
          profileImagePickerProvider.overrideWithValue(_NoopImagePicker()),
          localeProvider.overrideWith((ref) => null),
          themeModeProvider.overrideWith((ref) => ThemeMode.dark),
        ],
      );
      addTearDown(container.dispose);
      final router = container.read(appRouterProvider);
      router.go('/moderation');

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
