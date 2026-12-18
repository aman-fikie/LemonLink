import '../../../l10n/generated/app_localizations.dart';
import '../../auth/application/auth_api.dart';
import '../../auth/application/auth_models.dart';
import '../../auth/validation/auth_error_messages.dart';
import 'exchange_models.dart';

/// Localized message for a Lemon Exchange or connection request error.
///
/// The backend sends stable codes; exchange-specific codes get their own
/// localized text, and the remaining errors fall back to the shared auth
/// error messages (network, session, validation, unknown).
String exchangeErrorMessage(AppLocalizations l10n, Object? error) {
  if (error is AuthApiException) {
    switch (error.code) {
      case 'SELF_EXCHANGE_NOT_ALLOWED':
        return l10n.errorSelfExchange;
      case 'EXCHANGE_BLOCKED':
        return l10n.errorExchangeBlocked;
      case 'ALREADY_CONNECTED':
        return l10n.errorAlreadyConnected;
      case 'EXCHANGE_ALREADY_PENDING':
        return l10n.errorExchangeAlreadyPending;
      case 'EXCHANGE_NOT_PENDING':
        return l10n.errorExchangeNotPending;
      case 'EXCHANGE_FORBIDDEN':
        return l10n.errorExchangeForbidden;
      case 'EXCHANGE_NOT_FOUND':
      case 'RECIPIENT_NOT_FOUND':
        return l10n.errorExchangeNotFound;
      case 'CONNECTION_NOT_FOUND':
        return l10n.errorConnectionNotFound;
    }
    return authErrorMessage(l10n, error.error);
  }
  return authErrorMessage(l10n, AuthError.unknown);
}

/// Localized label for an exchange status indicator.
String exchangeStatusLabel(AppLocalizations l10n, ExchangeStatus status) {
  return switch (status) {
    ExchangeStatus.accepted => l10n.exchangeStatusAccepted,
    ExchangeStatus.declined => l10n.exchangeStatusDeclined,
    ExchangeStatus.cancelled => l10n.exchangeStatusCancelled,
    ExchangeStatus.pending => l10n.exchangeStatusPending,
  };
}
