import '../../../l10n/generated/app_localizations.dart';
import '../application/auth_models.dart';

/// Localized message for an authentication error.
String authErrorMessage(AppLocalizations l10n, AuthError? error) {
  return switch (error) {
    AuthError.invalidCredentials => l10n.errorInvalidCredentials,
    AuthError.accountExists => l10n.errorAccountExists,
    AuthError.ageRestricted => l10n.errorAgeRestricted,
    AuthError.weakPassword => l10n.errorWeakPassword,
    AuthError.accountInactive => l10n.errorAccountInactive,
    AuthError.sessionExpired => l10n.errorSessionExpired,
    AuthError.validation => l10n.errorValidation,
    AuthError.network => l10n.errorNetwork,
    AuthError.notFound => l10n.errorProfileNotFound,
    AuthError.invalidMedia => l10n.errorInvalidMedia,
    AuthError.tooLarge => l10n.errorImageTooLarge,
    AuthError.unknown || null => l10n.errorGeneric,
  };
}
