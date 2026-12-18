import '../../../l10n/generated/app_localizations.dart';
import '../../auth/application/auth_api.dart';
import '../../auth/application/auth_models.dart';
import '../../auth/validation/auth_error_messages.dart';

/// Localized message for a messaging request error. The backend sends stable
/// codes; messaging-specific codes get their own text and other errors fall
/// back to the shared auth error messages.
String messagingErrorMessage(AppLocalizations l10n, Object? error) {
  if (error is AuthApiException) {
    switch (error.code) {
      case 'CONNECTION_REQUIRED':
        return l10n.errorConnectionRequired;
      case 'MESSAGING_BLOCKED':
        return l10n.errorMessagingBlocked;
      case 'CONVERSATION_NOT_FOUND':
        return l10n.errorConversationNotFound;
      case 'MESSAGE_NOT_FOUND':
        return l10n.errorMessageNotFound;
      case 'MESSAGE_FORBIDDEN':
        return l10n.errorMessageForbidden;
      case 'SELF_CONVERSATION_NOT_ALLOWED':
        return l10n.errorSelfConversation;
      case 'USER_NOT_FOUND':
        return l10n.errorUserNotFound;
      case 'GROUP_NOT_FOUND':
        return l10n.errorGroupNotFound;
      case 'GROUP_FORBIDDEN':
        return l10n.errorGroupForbidden;
      case 'GROUP_MEMBER_NOT_FOUND':
        return l10n.errorGroupMemberNotFound;
      case 'GROUP_OWNER_CANNOT_LEAVE':
        return l10n.errorGroupOwnerCannotLeave;
    }
    return authErrorMessage(l10n, error.error);
  }
  return authErrorMessage(l10n, AuthError.unknown);
}
