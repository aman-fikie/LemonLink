import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/localization/locale_provider.dart';
import '../../core/theme/theme_mode_provider.dart';
import '../../core/widgets/widgets.dart';
import '../../l10n/generated/app_localizations.dart';

/// Language and appearance settings. Changes apply immediately and are
/// persisted by the app preference listener.
class SettingsScreen extends ConsumerWidget {
  const SettingsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final languageCode =
        Localizations.localeOf(context).languageCode == 'am' ? 'am' : 'en';
    final themeMode = ref.watch(themeModeProvider);

    return AppScaffold(
      appBar: AppBar(title: Text(l10n.settingsTitle)),
      body: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            l10n.settingsSubtitle,
            style: theme.textTheme.bodyMedium?.copyWith(
              color: scheme.onSurfaceVariant,
            ),
          ),
          const SizedBox(height: 20),
          AppSectionHeader(
            title: l10n.settingsLanguageTitle,
            subtitle: l10n.settingsLanguageDescription,
          ),
          const SizedBox(height: 10),
          AppCard(
            child: Wrap(
              spacing: 10,
              runSpacing: 8,
              children: [
                ChoiceChip(
                  key: const ValueKey('settings-language-en'),
                  avatar: const Icon(Icons.translate_rounded, size: 18),
                  label: Text(l10n.languageEnglish),
                  selected: languageCode == 'en',
                  onSelected: (_) {
                    ref.read(localeProvider.notifier).state =
                        const Locale('en');
                  },
                ),
                ChoiceChip(
                  key: const ValueKey('settings-language-am'),
                  avatar: const Icon(Icons.translate_rounded, size: 18),
                  label: Text(l10n.languageAmharic),
                  selected: languageCode == 'am',
                  onSelected: (_) {
                    ref.read(localeProvider.notifier).state =
                        const Locale('am');
                  },
                ),
              ],
            ),
          ),
          const SizedBox(height: 24),
          AppSectionHeader(
            title: l10n.settingsAppearanceTitle,
            subtitle: l10n.settingsAppearanceDescription,
          ),
          const SizedBox(height: 10),
          AppCard(
            child: Wrap(
              spacing: 10,
              runSpacing: 8,
              children: [
                _ThemeChoice(
                  key: const ValueKey('settings-theme-dark'),
                  label: l10n.themeDark,
                  icon: Icons.dark_mode_outlined,
                  selected: themeMode == ThemeMode.dark,
                  onSelected: () {
                    ref.read(themeModeProvider.notifier).state = ThemeMode.dark;
                  },
                ),
                _ThemeChoice(
                  key: const ValueKey('settings-theme-light'),
                  label: l10n.themeLight,
                  icon: Icons.light_mode_outlined,
                  selected: themeMode == ThemeMode.light,
                  onSelected: () {
                    ref.read(themeModeProvider.notifier).state =
                        ThemeMode.light;
                  },
                ),
                _ThemeChoice(
                  key: const ValueKey('settings-theme-system'),
                  label: l10n.themeSystem,
                  icon: Icons.brightness_auto_outlined,
                  selected: themeMode == ThemeMode.system,
                  onSelected: () {
                    ref.read(themeModeProvider.notifier).state =
                        ThemeMode.system;
                  },
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _ThemeChoice extends StatelessWidget {
  const _ThemeChoice({
    super.key,
    required this.label,
    required this.icon,
    required this.selected,
    required this.onSelected,
  });

  final String label;
  final IconData icon;
  final bool selected;
  final VoidCallback onSelected;

  @override
  Widget build(BuildContext context) {
    return ChoiceChip(
      avatar: Icon(icon, size: 18),
      label: Text(label),
      selected: selected,
      onSelected: (_) => onSelected(),
    );
  }
}
