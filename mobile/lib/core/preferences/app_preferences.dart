import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:material_ui/material_ui.dart';

/// Saved language and theme choices restored at app start.
@immutable
class AppPreferenceValues {
  const AppPreferenceValues({
    this.locale,
    this.themeMode = ThemeMode.dark,
  });

  /// Explicit language choice, or `null` to follow the device language.
  final Locale? locale;

  /// Theme choice. Dark mode is the LEMONLINK default.
  final ThemeMode themeMode;
}

/// Persistence contract for user experience preferences.
abstract class AppPreferences {
  Future<AppPreferenceValues> load();
  Future<void> saveLocale(String? languageCode);
  Future<void> saveThemeMode(ThemeMode mode);
}

/// Stores language and theme choices in platform secure storage.
///
/// Storage errors are ignored so the app still starts with safe defaults.
class SecureAppPreferences implements AppPreferences {
  SecureAppPreferences({FlutterSecureStorage? storage})
      : _storage = storage ?? const FlutterSecureStorage();

  final FlutterSecureStorage _storage;

  static const String localeKey = 'lemonlink.prefs.locale';
  static const String themeModeKey = 'lemonlink.prefs.theme_mode';

  @override
  Future<AppPreferenceValues> load() async {
    try {
      final languageCode = await _storage.read(key: localeKey);
      final themeName = await _storage.read(key: themeModeKey);
      return AppPreferenceValues(
        locale: _parseLocale(languageCode),
        themeMode: _parseThemeMode(themeName),
      );
    } catch (_) {
      return const AppPreferenceValues();
    }
  }

  @override
  Future<void> saveLocale(String? languageCode) async {
    try {
      if (languageCode == 'en' || languageCode == 'am') {
        await _storage.write(key: localeKey, value: languageCode);
      } else {
        await _storage.delete(key: localeKey);
      }
    } catch (_) {
      // A storage failure must not block the language switch.
    }
  }

  @override
  Future<void> saveThemeMode(ThemeMode mode) async {
    try {
      await _storage.write(key: themeModeKey, value: mode.name);
    } catch (_) {
      // A storage failure must not block the theme switch.
    }
  }

  static Locale? _parseLocale(String? code) {
    if (code == 'en' || code == 'am') {
      return Locale(code!);
    }
    return null;
  }

  static ThemeMode _parseThemeMode(String? name) {
    return switch (name) {
      'light' => ThemeMode.light,
      'system' => ThemeMode.system,
      'dark' => ThemeMode.dark,
      _ => ThemeMode.dark,
    };
  }
}

/// App preferences provider. Override in tests with an in-memory store.
final appPreferencesProvider = Provider<AppPreferences>(
  (ref) => SecureAppPreferences(),
);
