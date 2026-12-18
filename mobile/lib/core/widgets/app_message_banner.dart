import 'package:material_ui/material_ui.dart';

import '../theme/app_semantic_colors.dart';

/// Tone of [AppMessageBanner].
enum AppMessageBannerType { error, success, info }

/// Inline form-level message shown above an action button.
///
/// Use it for a server or mock authentication error, a success confirmation,
/// or an informational hint. It has an icon and text, with a 1 px border.
class AppMessageBanner extends StatelessWidget {
  const AppMessageBanner({
    super.key,
    required this.message,
    this.type = AppMessageBannerType.error,
  });

  final String message;
  final AppMessageBannerType type;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final colors = context.appColors;

    final (Color foreground, Color background, Color border, IconData icon) =
        switch (type) {
      AppMessageBannerType.error => (
          scheme.error,
          scheme.error.withValues(alpha: 0.10),
          scheme.error.withValues(alpha: 0.45),
          Icons.error_outline_rounded,
        ),
      AppMessageBannerType.success => (
          colors.onChipBackground,
          colors.chipBackground,
          colors.focusBorder.withValues(alpha: 0.5),
          Icons.check_circle_outline_rounded,
        ),
      AppMessageBannerType.info => (
          scheme.onSurfaceVariant,
          colors.inputFill,
          colors.surfaceBorder,
          Icons.info_outline_rounded,
        ),
    };

    return Semantics(
      liveRegion: true,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        decoration: BoxDecoration(
          color: background,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: border),
        ),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Icon(icon, size: 18, color: foreground),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                message,
                style: theme.textTheme.bodySmall?.copyWith(
                  color: foreground,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
