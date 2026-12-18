import '../../../l10n/generated/app_localizations.dart';

/// Form validators for the authentication and profile screens.
///
/// Each validator returns `null` when the value is valid, or a localized
/// message when it is not.
abstract final class AuthValidators {
  static final RegExp _emailPattern = RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]{2,}$');
  static final RegExp _phonePattern = RegExp(r'^\+?[0-9][0-9\s\-]{6,19}$');
  static final RegExp _usernamePattern = RegExp(r'^[a-zA-Z0-9_]{3,20}$');

  /// Email address or phone number.
  static String? identifier(String? value, AppLocalizations l10n) {
    final text = value?.trim() ?? '';
    if (text.isEmpty) {
      return l10n.validationIdentifierRequired;
    }
    if (!_emailPattern.hasMatch(text) && !_phonePattern.hasMatch(text)) {
      return l10n.validationIdentifierInvalid;
    }
    return null;
  }

  static String? password(String? value, AppLocalizations l10n) {
    final text = value ?? '';
    if (text.isEmpty) {
      return l10n.validationPasswordRequired;
    }
    if (text.length < 8) {
      return l10n.validationPasswordMin;
    }
    return null;
  }

  static String? fullName(String? value, AppLocalizations l10n) {
    final text = value?.trim() ?? '';
    if (text.isEmpty) {
      return l10n.validationFullNameRequired;
    }
    if (text.length < 2) {
      return l10n.validationFullNameShort;
    }
    return null;
  }

  static String? username(String? value, AppLocalizations l10n) {
    final text = value?.trim() ?? '';
    if (text.isEmpty) {
      return l10n.validationUsernameRequired;
    }
    if (!_usernamePattern.hasMatch(text)) {
      return l10n.validationUsernameInvalid;
    }
    return null;
  }

  /// Minimum age is 13. [now] is injectable for tests.
  static String? dateOfBirth(
    DateTime? value,
    AppLocalizations l10n, {
    DateTime? now,
  }) {
    if (value == null) {
      return l10n.validationDobRequired;
    }
    final today = now ?? DateTime.now();
    var age = today.year - value.year;
    final hadBirthday = today.month > value.month ||
        (today.month == value.month && today.day >= value.day);
    if (!hadBirthday) {
      age -= 1;
    }
    if (age < 13) {
      return l10n.validationDobTooYoung;
    }
    return null;
  }

  static String? displayName(String? value, AppLocalizations l10n) {
    final text = value?.trim() ?? '';
    if (text.isEmpty) {
      return l10n.validationDisplayNameRequired;
    }
    if (text.length < 2) {
      return l10n.validationDisplayNameShort;
    }
    return null;
  }

  static String? bio(String? value, AppLocalizations l10n) {
    if ((value?.trim() ?? '').length > 160) {
      return l10n.validationBioTooLong;
    }
    return null;
  }
}
