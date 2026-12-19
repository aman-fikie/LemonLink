import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'app.dart';
import 'core/localization/locale_provider.dart';
import 'core/preferences/app_preferences.dart';
import 'core/theme/theme_mode_provider.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final preferences = SecureAppPreferences();
  final saved = await preferences.load();
  runApp(
    ProviderScope(
      overrides: [
        appPreferencesProvider.overrideWithValue(preferences),
        localeProvider.overrideWith((ref) => saved.locale),
        themeModeProvider.overrideWith((ref) => saved.themeMode),
      ],
      child: const LemonLinkApp(),
    ),
  );
}
