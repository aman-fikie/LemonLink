import 'package:material_ui/material_ui.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme/app_semantic_colors.dart';
import '../../core/widgets/widgets.dart';
import '../../l10n/generated/app_localizations.dart';
import 'widgets/auth_top_bar.dart';

/// Welcome screen: first choice after onboarding. Offers account creation
/// and login.
class WelcomeScreen extends StatelessWidget {
  const WelcomeScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final colors = context.appColors;

    return AppScaffold(
      body: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const AuthTopBar(showBack: false),
          const SizedBox(height: 20),
          Container(
            height: 220,
            decoration: BoxDecoration(
              color: colors.illustrationBackground,
              borderRadius: BorderRadius.circular(24),
              border: Border.all(color: colors.surfaceBorder),
            ),
            clipBehavior: Clip.antiAlias,
            child: Image.asset(
              'assets/images/splash_lemon_dark.jpg',
              fit: BoxFit.cover,
              semanticLabel: l10n.welcomeTitle,
            ),
          ),
          const SizedBox(height: 24),
          AppHeadline(
            title: l10n.welcomeTitle,
            subtitle: l10n.welcomeSubtitle,
            textAlign: TextAlign.center,
          ),
          const SizedBox(height: 28),
          AppButton(
            label: l10n.createAccount,
            icon: Icons.person_add_alt_1_rounded,
            onPressed: () => context.go('/register'),
          ),
          const SizedBox(height: 12),
          AppButton(
            label: l10n.loginButton,
            variant: AppButtonVariant.secondary,
            onPressed: () => context.go('/login'),
          ),
          const SizedBox(height: 18),
          Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Icon(Icons.shield_outlined, size: 16, color: colors.link),
              const SizedBox(width: 6),
              Flexible(
                child: Text(
                  l10n.welcomeNote,
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: scheme.onSurfaceVariant,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
