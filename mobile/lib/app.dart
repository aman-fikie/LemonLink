import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'core/localization/locale_provider.dart';
import 'core/preferences/app_preferences.dart';
import 'core/router/app_router.dart';
import 'core/theme/app_theme.dart';
import 'core/theme/theme_mode_provider.dart';
import 'features/messaging/session_realtime_coordinator.dart';
import 'l10n/generated/app_localizations.dart';

class LemonLinkApp extends ConsumerWidget {
  const LemonLinkApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final router = ref.watch(appRouterProvider);
    final themeMode = ref.watch(themeModeProvider);
    final locale = ref.watch(localeProvider);

    ref.listen<Locale?>(localeProvider, (previous, next) {
      if (previous?.languageCode != next?.languageCode) {
        unawaited(
          ref.read(appPreferencesProvider).saveLocale(next?.languageCode),
        );
      }
    });
    ref.listen<ThemeMode>(themeModeProvider, (previous, next) {
      if (previous != next) {
        unawaited(ref.read(appPreferencesProvider).saveThemeMode(next));
      }
    });

    return MaterialApp.router(
      onGenerateTitle: (context) => AppLocalizations.of(context).appName,
      debugShowCheckedModeBanner: false,
      theme: AppTheme.light,
      darkTheme: AppTheme.dark,
      // Dark mode is the primary visual direction of LEMONLINK.
      themeMode: themeMode,
      locale: locale,
      localizationsDelegates: AppLocalizations.localizationsDelegates,
      supportedLocales: AppLocalizations.supportedLocales,
      routerConfig: router,
      builder: (context, child) => SessionRealtimeCoordinator(
        child: child ?? const SizedBox.shrink(),
      ),
    );
  }
}
