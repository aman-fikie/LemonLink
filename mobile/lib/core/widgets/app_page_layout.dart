import 'package:material_ui/material_ui.dart';

import '../theme/app_semantic_colors.dart';
import 'app_button.dart';
import 'app_logo.dart';

/// Shared page scaffold for LEMONLINK screens.
///
/// Applies the theme background, safe-area handling, responsive horizontal
/// padding (16 on very narrow phones, 20 on phones, 32 on tablets), a readable
/// maximum content width, and an optional scroll view. Set [scrollable] to
/// false when the body manages its own scrolling (for example a sliver list).
class AppScaffold extends StatelessWidget {
  const AppScaffold({
    super.key,
    required this.body,
    this.appBar,
    this.bottomNavigationBar,
    this.floatingActionButton,
    this.padding,
    this.maxContentWidth = 600,
    this.scrollable = true,
    this.safeArea = true,
    this.backgroundColor,
    this.resizeToAvoidBottomInset,
  });

  final Widget body;
  final PreferredSizeWidget? appBar;
  final Widget? bottomNavigationBar;
  final Widget? floatingActionButton;

  /// Overrides the responsive default padding when provided.
  final EdgeInsetsGeometry? padding;

  /// Maximum width of the centered content column.
  final double maxContentWidth;

  final bool scrollable;
  final bool safeArea;
  final Color? backgroundColor;
  final bool? resizeToAvoidBottomInset;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    final Widget content = LayoutBuilder(
      builder: (context, constraints) {
        final width = constraints.maxWidth;
        final EdgeInsetsGeometry effectivePadding = padding ??
            EdgeInsets.fromLTRB(
              width < 360 ? 16 : (width < 600 ? 20 : 32),
              12,
              width < 360 ? 16 : (width < 600 ? 20 : 32),
              24,
            );

        final Widget constrained = Align(
          alignment: Alignment.topCenter,
          child: ConstrainedBox(
            constraints: BoxConstraints(maxWidth: maxContentWidth),
            child: Padding(padding: effectivePadding, child: body),
          ),
        );

        if (!scrollable) {
          return constrained;
        }
        return SingleChildScrollView(
          keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
          child: constrained,
        );
      },
    );

    return Scaffold(
      backgroundColor: backgroundColor ?? theme.scaffoldBackgroundColor,
      appBar: appBar,
      bottomNavigationBar: bottomNavigationBar,
      floatingActionButton: floatingActionButton,
      resizeToAvoidBottomInset: resizeToAvoidBottomInset,
      body: safeArea
          ? SafeArea(
              top: appBar == null,
              bottom: bottomNavigationBar == null,
              child: content,
            )
          : content,
    );
  }
}

/// Compact top bar with an optional back button, title, and trailing widget.
///
/// The back button uses the circular outlined LEMONLINK icon button.
class AppTopBar extends StatelessWidget {
  const AppTopBar({
    super.key,
    this.title,
    this.titleWidget,
    this.onBack,
    this.trailing,
    this.showBack = true,
    this.centerTitle = false,
  }) : assert(
          title == null || titleWidget == null,
          'Use either title or titleWidget, not both.',
        );

  final String? title;

  /// Custom title widget, for example a brand wordmark.
  final Widget? titleWidget;

  final VoidCallback? onBack;
  final Widget? trailing;
  final bool showBack;
  final bool centerTitle;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    final VoidCallback handleBack = onBack ??
        () {
          final navigator = Navigator.of(context);
          if (navigator.canPop()) {
            navigator.pop();
          }
        };

    final leading = showBack
        ? AppIconButton(
            icon: Icons.arrow_back_rounded,
            tooltip: MaterialLocalizations.of(context).backButtonTooltip,
            onPressed: handleBack,
          )
        : null;

    final Widget? titleContent = titleWidget ??
        (title == null
            ? null
            : Text(
                title!,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: theme.textTheme.titleMedium?.copyWith(
                  fontWeight: FontWeight.w700,
                ),
              ));

    return SizedBox(
      height: 56,
      child: centerTitle
          ? Stack(
              alignment: Alignment.center,
              children: [
                if (titleContent != null)
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 60),
                    child: titleContent,
                  ),
                Row(
                  children: [
                    if (leading != null) leading else const SizedBox(width: 48),
                    const Spacer(),
                    if (trailing != null) trailing!,
                  ],
                ),
              ],
            )
          : Row(
              children: [
                if (leading != null) ...[leading, const SizedBox(width: 12)],
                if (titleContent != null) Expanded(child: titleContent),
                if (trailing != null) trailing!,
              ],
            ),
    );
  }
}

/// Brand header: LEMONLINK wordmark on the left and optional trailing widget
/// (for example a small action pill or icon button) on the right.
class AppBrandHeader extends StatelessWidget {
  const AppBrandHeader({super.key, this.trailing});

  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      children: [
        const LemonWordmark(),
        if (trailing != null) trailing!,
      ],
    );
  }
}

/// Page headline with an optional eyebrow label and subtitle. Used at the top
/// of onboarding and form pages.
class AppHeadline extends StatelessWidget {
  const AppHeadline({
    super.key,
    required this.title,
    this.subtitle,
    this.eyebrow,
    this.textAlign = TextAlign.start,
  });

  final String title;
  final String? subtitle;
  final String? eyebrow;
  final TextAlign textAlign;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final colors = context.appColors;
    final isCentered = textAlign == TextAlign.center;

    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment:
          isCentered ? CrossAxisAlignment.center : CrossAxisAlignment.start,
      children: [
        if (eyebrow != null) ...[
          Text(
            eyebrow!.toUpperCase(),
            textAlign: textAlign,
            style: theme.textTheme.labelSmall?.copyWith(
              color: colors.link,
              fontWeight: FontWeight.w700,
              letterSpacing: 0.9,
            ),
          ),
          const SizedBox(height: 8),
        ],
        Text(
          title,
          textAlign: textAlign,
          style: theme.textTheme.headlineMedium?.copyWith(
            fontWeight: FontWeight.w800,
            height: 1.25,
          ),
        ),
        if (subtitle != null) ...[
          const SizedBox(height: 8),
          Text(
            subtitle!,
            textAlign: textAlign,
            style: theme.textTheme.bodyMedium?.copyWith(
              color: scheme.onSurfaceVariant,
            ),
          ),
        ],
      ],
    );
  }
}

/// Section title row with optional subtitle, text action, or custom trailing
/// widget. Used above stories, search results, feeds, and lists.
class AppSectionHeader extends StatelessWidget {
  const AppSectionHeader({
    super.key,
    required this.title,
    this.subtitle,
    this.actionLabel,
    this.onAction,
    this.trailing,
  });

  final String title;
  final String? subtitle;
  final String? actionLabel;
  final VoidCallback? onAction;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final colors = context.appColors;

    return Row(
      crossAxisAlignment: CrossAxisAlignment.center,
      children: [
        Expanded(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                title,
                style: theme.textTheme.titleMedium?.copyWith(
                  fontWeight: FontWeight.w800,
                ),
              ),
              if (subtitle != null) ...[
                const SizedBox(height: 2),
                Text(
                  subtitle!,
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: scheme.onSurfaceVariant,
                  ),
                ),
              ],
            ],
          ),
        ),
        if (actionLabel != null && onAction != null)
          TextButton(
            onPressed: onAction,
            style: TextButton.styleFrom(
              foregroundColor: colors.link,
              minimumSize: const Size(48, 48),
              padding: const EdgeInsets.symmetric(horizontal: 8),
            ),
            child: Text(
              actionLabel!,
              style: theme.textTheme.labelMedium?.copyWith(
                color: colors.link,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
        if (trailing != null) trailing!,
      ],
    );
  }
}
