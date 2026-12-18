import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../l10n/generated/app_localizations.dart';
import '../localization/locale_provider.dart';
import '../theme/app_semantic_colors.dart';

/// Compact language toggle in the style of the Stitch top bar.
///
/// Shows the other language: "አማ" while the app is in English, and "EN"
/// while it is in Amharic. Touch target is at least 48 x 48 logical pixels.
class AppLanguagePill extends ConsumerWidget {
  const AppLanguagePill({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final colors = context.appColors;
    final l10n = AppLocalizations.of(context);
    final current = Localizations.maybeLocaleOf(context) ?? const Locale('en');
    final isAmharic = current.languageCode == 'am';
    final label =
        isAmharic ? l10n.languageEnglishShort : l10n.languageAmharicShort;

    return Semantics(
      button: true,
      label: l10n.languageToggleTooltip,
      excludeSemantics: true,
      child: Tooltip(
        message: l10n.languageToggleTooltip,
        child: InkWell(
          onTap: () {
            ref.read(localeProvider.notifier).state =
                isAmharic ? const Locale('en') : const Locale('am');
          },
          borderRadius: BorderRadius.circular(999),
          child: ConstrainedBox(
            constraints: const BoxConstraints(minWidth: 48, minHeight: 48),
            child: Container(
              alignment: Alignment.center,
              padding: const EdgeInsets.symmetric(horizontal: 12),
              decoration: BoxDecoration(
                color: colors.inputFill,
                borderRadius: BorderRadius.circular(999),
                border: Border.all(color: colors.surfaceBorder),
              ),
              child: Text(
                label,
                style: theme.textTheme.labelMedium?.copyWith(
                  fontWeight: FontWeight.w700,
                  color: theme.colorScheme.onSurface,
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
