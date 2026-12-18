import '../../l10n/generated/app_localizations.dart';
import '../auth/application/auth_api.dart';
import '../auth/application/auth_models.dart';
import '../auth/validation/auth_error_messages.dart';

/// Localized message for a profile request error.
String profileErrorMessage(AppLocalizations l10n, Object? error) {
  final code = error is AuthApiException ? error.error : AuthError.unknown;
  return authErrorMessage(l10n, code);
}
