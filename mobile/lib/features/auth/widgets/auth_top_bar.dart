import 'package:material_ui/material_ui.dart';
import 'package:go_router/go_router.dart';

import '../../../core/widgets/widgets.dart';

/// Top bar used by the authentication screens.
///
/// Mirrors the Stitch layout: circular back button on the left, centered
/// LEMONLINK wordmark, and the compact language pill on the right.
class AuthTopBar extends StatelessWidget {
  const AuthTopBar({
    super.key,
    this.showBack = true,
    this.onBack,
  });

  final bool showBack;
  final VoidCallback? onBack;

  @override
  Widget build(BuildContext context) {
    void handleBack() {
      if (onBack != null) {
        onBack!();
        return;
      }
      if (context.canPop()) {
        context.pop();
      } else {
        context.go('/welcome');
      }
    }

    return AppTopBar(
      centerTitle: true,
      showBack: showBack,
      onBack: handleBack,
      titleWidget: const LemonWordmark(markSize: 28, fontSize: 16),
      trailing: const AppLanguagePill(),
    );
  }
}

/// Small footer row such as "New to LEMONLINK? Create account".
class AuthSwitchLink extends StatelessWidget {
  const AuthSwitchLink({
    super.key,
    required this.prompt,
    required this.actionLabel,
    required this.onPressed,
  });

  final String prompt;
  final String actionLabel;
  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;

    return Wrap(
      alignment: WrapAlignment.center,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        Text(
          prompt,
          style: theme.textTheme.bodyMedium?.copyWith(
            color: scheme.onSurfaceVariant,
          ),
        ),
        TextButton(
          onPressed: onPressed,
          child: Text(
            actionLabel,
            style: theme.textTheme.labelLarge,
          ),
        ),
      ],
    );
  }
}
