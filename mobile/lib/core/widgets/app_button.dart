import 'package:material_ui/material_ui.dart';

import '../theme/app_semantic_colors.dart';

/// Visual variants of [AppButton].
enum AppButtonVariant {
  /// Neon green pill with black text. Main action on a screen.
  primary,

  /// Filled neutral pill with a thin border. Secondary actions.
  secondary,

  /// Text-only action in the accessible link color.
  ghost,
}

/// Reusable LEMONLINK pill button.
///
/// Matches the approved Stitch buttons: stadium shape, bold label, 52 logical
/// pixels tall (accessible touch target), no shadow or glow. A loading state
/// keeps the button colors and blocks taps while showing a small spinner.
class AppButton extends StatelessWidget {
  const AppButton({
    super.key,
    required this.label,
    required this.onPressed,
    this.variant = AppButtonVariant.primary,
    this.icon,
    this.trailingIcon,
    this.isLoading = false,
    this.isExpanded = true,
    this.semanticLabel,
  });

  final String label;
  final VoidCallback? onPressed;
  final AppButtonVariant variant;
  final IconData? icon;
  final IconData? trailingIcon;
  final bool isLoading;

  /// When true (default), the button fills the available width.
  final bool isExpanded;

  /// Optional accessibility label. The visible [label] is used when null.
  final String? semanticLabel;

  static const double minHeight = 52;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final colors = context.appColors;

    final Color background;
    final Color foreground;
    final BorderSide side;
    switch (variant) {
      case AppButtonVariant.primary:
        background = scheme.primary;
        foreground = scheme.onPrimary;
        side = BorderSide.none;
      case AppButtonVariant.secondary:
        background = colors.inputFill;
        foreground = scheme.onSurface;
        side = BorderSide(color: colors.surfaceBorder);
      case AppButtonVariant.ghost:
        background = Colors.transparent;
        foreground = colors.link;
        side = BorderSide.none;
    }

    final bool isInteractive = onPressed != null && !isLoading;
    // A loading button stays visually enabled but ignores taps.
    final VoidCallback? action = isLoading ? () {} : onPressed;
    final textStyle = theme.textTheme.labelLarge?.copyWith(color: foreground);

    final style = ButtonStyle(
      backgroundColor: WidgetStateProperty.resolveWith<Color>((states) {
        if (states.contains(WidgetState.disabled)) {
          return background.withValues(alpha: background.a * 0.38);
        }
        return background;
      }),
      foregroundColor: WidgetStateProperty.resolveWith<Color>((states) {
        if (states.contains(WidgetState.disabled)) {
          return foreground.withValues(alpha: 0.55);
        }
        return foreground;
      }),
      overlayColor: WidgetStatePropertyAll<Color>(
        foreground.withValues(alpha: 0.08),
      ),
      side: WidgetStatePropertyAll<BorderSide>(side),
      elevation: const WidgetStatePropertyAll<double>(0),
      shadowColor: const WidgetStatePropertyAll<Color>(Colors.transparent),
      surfaceTintColor: const WidgetStatePropertyAll<Color>(
        Colors.transparent,
      ),
      minimumSize: const WidgetStatePropertyAll<Size>(Size(0, minHeight)),
      padding: WidgetStatePropertyAll<EdgeInsetsGeometry>(
        EdgeInsets.symmetric(
          horizontal: variant == AppButtonVariant.ghost ? 12 : 24,
          vertical: 10,
        ),
      ),
      shape: const WidgetStatePropertyAll<OutlinedBorder>(StadiumBorder()),
      textStyle: WidgetStatePropertyAll<TextStyle?>(textStyle),
    );

    final Widget content = Row(
      mainAxisSize: isExpanded ? MainAxisSize.max : MainAxisSize.min,
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        if (isLoading) ...[
          SizedBox(
            width: 18,
            height: 18,
            child: CircularProgressIndicator(
              strokeWidth: 2.2,
              color: foreground,
            ),
          ),
          const SizedBox(width: 10),
        ] else if (icon != null) ...[
          Icon(icon, size: 20, color: foreground),
          const SizedBox(width: 8),
        ],
        Flexible(
          child: Text(
            label,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            textAlign: TextAlign.center,
            style: textStyle,
          ),
        ),
        if (trailingIcon != null && !isLoading) ...[
          const SizedBox(width: 8),
          Icon(trailingIcon, size: 20, color: foreground),
        ],
      ],
    );

    final Widget button = switch (variant) {
      AppButtonVariant.primary => FilledButton(
          style: style,
          onPressed: action,
          child: content,
        ),
      AppButtonVariant.secondary => OutlinedButton(
          style: style,
          onPressed: action,
          child: content,
        ),
      AppButtonVariant.ghost => TextButton(
          style: style,
          onPressed: action,
          child: content,
        ),
    };

    final Widget sized =
        isExpanded ? SizedBox(width: double.infinity, child: button) : button;

    if (semanticLabel != null) {
      return Semantics(
        button: true,
        enabled: isInteractive,
        label: semanticLabel,
        onTap: isInteractive ? onPressed : null,
        excludeSemantics: true,
        child: sized,
      );
    }

    return Semantics(button: true, enabled: isInteractive, child: sized);
  }
}

/// Circular outlined icon button for headers and compact actions.
///
/// The minimum touch target is 48 x 48 logical pixels.
class AppIconButton extends StatelessWidget {
  const AppIconButton({
    super.key,
    required this.icon,
    required this.onPressed,
    this.tooltip,
  });

  final IconData icon;
  final VoidCallback? onPressed;
  final String? tooltip;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final colors = context.appColors;

    return IconButton(
      onPressed: onPressed,
      tooltip: tooltip,
      icon: Icon(icon, size: 20),
      style: IconButton.styleFrom(
        backgroundColor: colors.inputFill,
        foregroundColor: scheme.onSurface,
        disabledForegroundColor: scheme.onSurface.withValues(alpha: 0.4),
        side: BorderSide(color: colors.surfaceBorder),
        shape: const CircleBorder(),
        minimumSize: const Size(48, 48),
        padding: EdgeInsets.zero,
      ),
    );
  }
}
