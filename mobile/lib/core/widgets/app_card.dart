import 'package:material_ui/material_ui.dart';

import '../theme/app_semantic_colors.dart';

/// Reusable LEMONLINK card: flat surface, rounded corners, thin border, and
/// no shadow or glow. Tap handling is built in through an ink ripple.
class AppCard extends StatelessWidget {
  const AppCard({
    super.key,
    required this.child,
    this.padding = const EdgeInsets.all(16),
    this.margin = EdgeInsets.zero,
    this.onTap,
    this.backgroundColor,
    this.borderColor,
    this.borderRadius = 20,
    this.borderWidth = 1,
  });

  final Widget child;
  final EdgeInsetsGeometry padding;
  final EdgeInsetsGeometry margin;
  final VoidCallback? onTap;
  final Color? backgroundColor;
  final Color? borderColor;
  final double borderRadius;
  final double borderWidth;

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    final radius = BorderRadius.circular(borderRadius);

    final Widget content = Padding(padding: padding, child: child);

    final Widget card = Material(
      color: backgroundColor ?? colors.cardBackground,
      elevation: 0,
      shadowColor: Colors.transparent,
      surfaceTintColor: Colors.transparent,
      clipBehavior: Clip.antiAlias,
      shape: RoundedRectangleBorder(
        borderRadius: radius,
        side: BorderSide(
          color: borderColor ?? colors.surfaceBorder,
          width: borderWidth,
        ),
      ),
      child: onTap == null
          ? content
          : InkWell(
              onTap: onTap,
              borderRadius: radius,
              child: content,
            ),
    );

    if (margin == EdgeInsets.zero) {
      return card;
    }
    return Padding(padding: margin, child: card);
  }
}
