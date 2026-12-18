import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme/app_semantic_colors.dart';
import '../../core/widgets/widgets.dart';
import '../../l10n/generated/app_localizations.dart';
import '../auth/application/auth_controller.dart';

/// Splash and loading screen from the approved Stitch design.
///
/// Restores a saved session from secure storage while showing the splash.
/// After [duration] it routes: signed in -> home, onboarding seen -> welcome,
/// otherwise -> onboarding.
class SplashScreen extends ConsumerStatefulWidget {
  const SplashScreen({
    super.key,
    this.duration = const Duration(milliseconds: 1600),
  });

  final Duration duration;

  @override
  ConsumerState<SplashScreen> createState() => _SplashScreenState();
}

class _SplashScreenState extends ConsumerState<SplashScreen> {
  @override
  void initState() {
    super.initState();
    // Start restore after the first frame so provider state is not changed
    // while the widget tree is building.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) {
        _continue();
      }
    });
  }

  Future<void> _continue() async {
    final restore = ref.read(authControllerProvider.notifier).restoreSession();
    await Future.wait([
      Future<void>.delayed(widget.duration),
      restore,
    ]);
    if (!mounted) {
      return;
    }
    final signedIn = ref.read(authControllerProvider).isAuthenticated;
    if (signedIn) {
      context.go('/home');
    } else if (ref.read(onboardingCompletedProvider)) {
      context.go('/welcome');
    } else {
      context.go('/onboarding');
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final colors = context.appColors;

    return AppScaffold(
      scrollable: false,
      padding: const EdgeInsets.fromLTRB(24, 24, 24, 28),
      body: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Expanded(
            child: Center(
              child: SingleChildScrollView(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Container(
                      width: double.infinity,
                      constraints: const BoxConstraints(maxHeight: 260),
                      decoration: BoxDecoration(
                        color: colors.illustrationBackground,
                        borderRadius: BorderRadius.circular(24),
                        border: Border.all(color: colors.surfaceBorder),
                      ),
                      clipBehavior: Clip.antiAlias,
                      child: Image.asset(
                        'assets/images/splash_lemon_dark.jpg',
                        height: 230,
                        fit: BoxFit.cover,
                        semanticLabel: l10n.tagline,
                      ),
                    ),
                    const SizedBox(height: 24),
                    const LemonWordmark(markSize: 36, fontSize: 24),
                    const SizedBox(height: 10),
                    Text(
                      l10n.tagline,
                      textAlign: TextAlign.center,
                      style: theme.textTheme.labelMedium?.copyWith(
                        color: colors.link,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      l10n.onboardingAmharicLine,
                      textAlign: TextAlign.center,
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: theme.colorScheme.onSurfaceVariant,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
          const SizedBox(height: 20),
          AppLinearLoader(
            height: 4,
            semanticsLabel: l10n.splashLoading,
          ),
          const SizedBox(height: 12),
          Text(
            l10n.splashLoading,
            textAlign: TextAlign.center,
            style: theme.textTheme.bodySmall?.copyWith(
              color: theme.colorScheme.onSurfaceVariant,
              fontWeight: FontWeight.w600,
            ),
          ),
        ],
      ),
    );
  }
}
