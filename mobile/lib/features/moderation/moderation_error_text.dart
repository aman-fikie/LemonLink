import '../../l10n/generated/app_localizations.dart';
import '../auth/application/auth_api.dart';
import '../auth/validation/auth_error_messages.dart';

/// Maps moderation API errors to localized, user-facing text.
String moderationErrorMessage(AppLocalizations l10n, Object? error) {
  if (error is AuthApiException) {
    switch (error.code) {
      case 'BLOCK_SELF_NOT_ALLOWED':
        return l10n.moderationErrorBlockSelf;
      case 'USER_NOT_FOUND':
        return l10n.moderationErrorUserNotFound;
      case 'BLOCK_NOT_FOUND':
      case 'REPORT_NOT_FOUND':
        return l10n.moderationErrorReportNotFound;
      case 'REPORT_TARGET_NOT_FOUND':
      case 'REPORT_TARGET_NOT_ACTIONABLE':
        return l10n.moderationErrorReportTargetNotFound;
      case 'REPORT_SELF_NOT_ALLOWED':
        return l10n.moderationErrorReportSelf;
      case 'REPORT_ALREADY_OPEN':
      case 'REPORT_ALREADY_CLOSED':
        return l10n.moderationErrorAlreadyOpen;
      case 'MODERATOR_REQUIRED':
        return l10n.moderationErrorModeratorRequired;
      case 'MODERATION_ACTION_NOT_ALLOWED':
        return l10n.moderationErrorActionNotAllowed;
      case 'USER_NOT_ACTIVE':
        return l10n.moderationErrorUserNotActive;
      default:
        return authErrorMessage(l10n, error.error);
    }
  }
  return l10n.moderationErrorGeneric;
}
