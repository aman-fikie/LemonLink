import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../auth/application/auth_controller.dart';
import 'moderation_api.dart';
import 'moderation_models.dart';

/// REST client used by blocking, reporting, and moderation screens.
final moderationApiProvider = Provider<ModerationApi>(
  (ref) => HttpModerationApi(),
);

/// Users blocked by the signed-in account.
final blockedUsersProvider =
    FutureProvider.autoDispose<BlockedUserPage>((ref) async {
  ref.watch(authControllerProvider.select((state) => state.isAuthenticated));
  return ref.read(authControllerProvider.notifier).withAccessToken(
      (token) => ref.read(moderationApiProvider).getBlockedUsers(token));
});

/// Reports submitted by the signed-in account.
final myReportsProvider =
    FutureProvider.autoDispose<ModerationReportPage>((ref) async {
  ref.watch(authControllerProvider.select((state) => state.isAuthenticated));
  return ref.read(authControllerProvider.notifier).withAccessToken(
        (token) => ref.read(moderationApiProvider).getMyReports(token),
      );
});

/// One of the signed-in user's reports, with its history.
final myReportProvider = FutureProvider.autoDispose
    .family<ModerationReport, String>((ref, reportId) async {
  ref.watch(authControllerProvider.select((state) => state.isAuthenticated));
  return ref.read(authControllerProvider.notifier).withAccessToken(
        (token) => ref.read(moderationApiProvider).getMyReport(token, reportId),
      );
});

/// Moderation queue filtered by status.
final moderationReportsProvider = FutureProvider.autoDispose
    .family<ModerationReportPage, ReportStatus>((ref, status) async {
  ref.watch(authControllerProvider.select((state) => state.isAuthenticated));
  return ref.read(authControllerProvider.notifier).withAccessToken(
        (token) => ref
            .read(moderationApiProvider)
            .getModerationReports(token, status: status),
      );
});

/// One report for moderators, with history.
final moderationReportProvider = FutureProvider.autoDispose
    .family<ModerationReport, String>((ref, reportId) async {
  ref.watch(authControllerProvider.select((state) => state.isAuthenticated));
  return ref.read(authControllerProvider.notifier).withAccessToken(
        (token) => ref
            .read(moderationApiProvider)
            .getModerationReport(token, reportId),
      );
});
