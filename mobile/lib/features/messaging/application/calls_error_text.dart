import '../../../l10n/generated/app_localizations.dart';
import '../../auth/application/auth_api.dart';
import '../../auth/application/auth_models.dart';
import '../../auth/validation/auth_error_messages.dart';
import 'calls_models.dart';

/// Localized message for a call request or signaling failure.
String callErrorMessage(AppLocalizations l10n, Object? error) {
  if (error is CallException) {
    switch (error.code) {
      case 'permission_denied':
        return l10n.callPermissionDenied;
      case 'media_unavailable':
        return l10n.callMediaUnavailable;
      case 'connection_failed':
        return l10n.callConnectionFailed;
    }
    return l10n.callFailed;
  }
  if (error is AuthApiException) {
    switch (error.code) {
      case 'SELF_CALL_NOT_ALLOWED':
        return l10n.errorSelfCall;
      case 'CONNECTION_REQUIRED':
        return l10n.errorConnectionRequired;
      case 'CALL_BLOCKED':
        return l10n.errorCallBlocked;
      case 'CALL_BUSY':
        return l10n.callBusy;
      case 'CALL_ALREADY_ACTIVE':
        return l10n.errorCallAlreadyActive;
      case 'CALL_NOT_FOUND':
        return l10n.errorCallNotFound;
      case 'CALL_FORBIDDEN':
        return l10n.errorCallForbidden;
      case 'CALL_NOT_ACTIVE':
      case 'CALL_INVALID_STATE':
        return l10n.errorCallInvalidState;
      case 'USER_NOT_FOUND':
        return l10n.errorUserNotFound;
    }
    return authErrorMessage(l10n, error.error);
  }
  return authErrorMessage(l10n, AuthError.unknown);
}
