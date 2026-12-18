import '../../../l10n/generated/app_localizations.dart';
import '../../auth/application/auth_api.dart';
import '../../auth/application/auth_models.dart';
import '../../auth/validation/auth_error_messages.dart';

/// Localized message for a community request error. The backend sends stable
/// codes; community-specific codes get their own text and other errors fall
/// back to the shared auth error messages.
String communityErrorMessage(AppLocalizations l10n, Object? error) {
  if (error is AuthApiException) {
    switch (error.code) {
      case 'COMMUNITY_NOT_FOUND':
        return l10n.errorCommunityNotFound;
      case 'COMMUNITY_FORBIDDEN':
        return l10n.errorCommunityForbidden;
      case 'COMMUNITY_MEMBER_NOT_FOUND':
        return l10n.errorCommunityMemberNotFound;
      case 'COMMUNITY_REQUEST_NOT_FOUND':
        return l10n.errorCommunityRequestNotFound;
      case 'COMMUNITY_MEMBERSHIP_REQUIRED':
        return l10n.errorCommunityMembershipRequired;
      case 'COMMUNITY_ALREADY_MEMBER':
        return l10n.errorCommunityAlreadyMember;
      case 'COMMUNITY_REQUEST_PENDING':
        return l10n.errorCommunityRequestPending;
      case 'COMMUNITY_REQUEST_NOT_PENDING':
        return l10n.errorCommunityRequestNotPending;
      case 'COMMUNITY_NAME_TAKEN':
        return l10n.errorCommunityNameTaken;
      case 'COMMUNITY_OWNER_CANNOT_LEAVE':
        return l10n.errorCommunityOwnerCannotLeave;
      case 'USER_NOT_FOUND':
        return l10n.errorUserNotFound;
    }
    return authErrorMessage(l10n, error.error);
  }
  return authErrorMessage(l10n, AuthError.unknown);
}
