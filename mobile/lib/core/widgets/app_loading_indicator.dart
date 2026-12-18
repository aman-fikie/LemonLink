import 'package:material_ui/material_ui.dart';

import '../theme/app_semantic_colors.dart';

/// Small circular loading indicator used inline and inside buttons.
class AppSpinner extends StatelessWidget {
  const AppSpinner({
    super.key,
    this.size = 24,
    this.strokeWidth = 2.5,
    this.color,
    this.semanticsLabel,
  });

  final double size;
  final double strokeWidth;
  final Color? color;
  final String? semanticsLabel;

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;

    return SizedBox(
      width: size,
      height: size,
      child: CircularProgressIndicator(
        strokeWidth: strokeWidth,
        color: color ?? colors.focusBorder,
        backgroundColor: colors.divider,
        semanticsLabel: semanticsLabel,
      ),
    );
  }
}

/// Thin, rounded, indeterminate loading bar (splash and page loading style).
class AppLinearLoader extends StatelessWidget {
  const AppLinearLoader({
    super.key,
    this.height = 4,
    this.color,
    this.backgroundColor,
    this.semanticsLabel,
  });

  final double height;
  final Color? color;
  final Color? backgroundColor;
  final String? semanticsLabel;

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;

    return ClipRRect(
      borderRadius: BorderRadius.circular(height),
      child: LinearProgressIndicator(
        minHeight: height,
        color: color ?? colors.focusBorder,
        backgroundColor: backgroundColor ?? colors.divider,
        semanticsLabel: semanticsLabel,
      ),
    );
  }
}

/// Centered loading state for a page or a large section.
class AppLoadingState extends StatelessWidget {
  const AppLoadingState({
    super.key,
    this.message,
    this.padding = const EdgeInsets.all(32),
  });

  final String? message;
  final EdgeInsetsGeometry padding;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return Center(
      child: Padding(
        padding: padding,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            AppSpinner(size: 28, semanticsLabel: message),
            if (message != null) ...[
              const SizedBox(height: 14),
              Text(
                message!,
                textAlign: TextAlign.center,
                style: theme.textTheme.bodyMedium?.copyWith(
                  color: theme.colorScheme.onSurfaceVariant,
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
