import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme/app_semantic_colors.dart';
import '../../core/widgets/widgets.dart';
import '../../l10n/generated/app_localizations.dart';
import '../auth/application/auth_controller.dart';

class _OnboardingSlide {
  const _OnboardingSlide({
    required this.title,
    required this.body,
    this.asset,
    this.icon,
    this.showAmharicLine = false,
  });

  final String title;
  final String body;
  final String? asset;
  final IconData? icon;
  final bool showAmharicLine;
}

/// Onboarding introduction: three slides that explain Lemon Exchange,
/// connections, and community features. Finishing or skipping marks the
/// mock onboarding state as complete and opens the welcome screen.
class OnboardingScreen extends ConsumerStatefulWidget {
  const OnboardingScreen({super.key});

  @override
  ConsumerState<OnboardingScreen> createState() => _OnboardingScreenState();
}

class _OnboardingScreenState extends ConsumerState<OnboardingScreen> {
  final PageController _pageController = PageController();
  int _index = 0;

  @override
  void dispose() {
    _pageController.dispose();
    super.dispose();
  }

  void _finish() {
    ref.read(onboardingCompletedProvider.notifier).state = true;
    context.go('/welcome');
  }

  void _next(int total) {
    if (_index >= total - 1) {
      _finish();
      return;
    }
    _pageController.nextPage(
      duration: const Duration(milliseconds: 280),
      curve: Curves.easeOutCubic,
    );
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final colors = context.appColors;

    final slides = <_OnboardingSlide>[
      _OnboardingSlide(
        title: l10n.onboardingTitle,
        body: l10n.onboardingBody,
        asset: 'assets/images/onboarding_warm_gesture.jpg',
        showAmharicLine: true,
      ),
      _OnboardingSlide(
        title: l10n.onboarding2Title,
        body: l10n.onboarding2Body,
        icon: Icons.handshake_outlined,
      ),
      _OnboardingSlide(
        title: l10n.onboarding3Title,
        body: l10n.onboarding3Body,
        icon: Icons.groups_rounded,
      ),
    ];
    final isLast = _index == slides.length - 1;

    return AppScaffold(
      body: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          AppBrandHeader(
            trailing: TextButton(
              onPressed: _finish,
              child: Text(l10n.skip),
            ),
          ),
          const SizedBox(height: 12),
          SizedBox(
            height: 500,
            child: PageView.builder(
              controller: _pageController,
              itemCount: slides.length,
              onPageChanged: (value) => setState(() => _index = value),
              itemBuilder: (context, index) {
                final slide = slides[index];
                return SingleChildScrollView(
                  physics: const NeverScrollableScrollPhysics(),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Container(
                        height: 250,
                        decoration: BoxDecoration(
                          color: colors.illustrationBackground,
                          borderRadius: BorderRadius.circular(24),
                          border: Border.all(color: colors.surfaceBorder),
                        ),
                        clipBehavior: Clip.antiAlias,
                        child: slide.asset != null
                            ? Image.asset(
                                slide.asset!,
                                fit: BoxFit.cover,
                                semanticLabel: slide.title,
                              )
                            : Center(
                                child: Container(
                                  width: 112,
                                  height: 112,
                                  decoration: BoxDecoration(
                                    color: colors.chipBackground,
                                    shape: BoxShape.circle,
                                    border: Border.all(
                                      color: colors.surfaceBorder,
                                    ),
                                  ),
                                  child: Icon(
                                    slide.icon,
                                    size: 52,
                                    color: colors.link,
                                  ),
                                ),
                              ),
                      ),
                      const SizedBox(height: 16),
                      Center(
                        child: AppStatusPill(
                          icon: Icons.auto_awesome_rounded,
                          label: l10n.onboardingBadge(index + 1, slides.length),
                        ),
                      ),
                      const SizedBox(height: 12),
                      Text(
                        slide.title,
                        textAlign: TextAlign.center,
                        style: theme.textTheme.headlineMedium?.copyWith(
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                      const SizedBox(height: 10),
                      Text(
                        slide.body,
                        textAlign: TextAlign.center,
                        style: theme.textTheme.bodyMedium?.copyWith(
                          color: theme.colorScheme.onSurfaceVariant,
                        ),
                      ),
                      if (slide.showAmharicLine) ...[
                        const SizedBox(height: 12),
                        Text(
                          l10n.onboardingAmharicLine,
                          textAlign: TextAlign.center,
                          style: theme.textTheme.bodySmall?.copyWith(
                            color: colors.link,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ],
                    ],
                  ),
                );
              },
            ),
          ),
          const SizedBox(height: 8),
          Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              for (var i = 0; i < slides.length; i++)
                AnimatedContainer(
                  duration: const Duration(milliseconds: 200),
                  margin: const EdgeInsets.symmetric(horizontal: 4),
                  width: i == _index ? 22 : 8,
                  height: 8,
                  decoration: BoxDecoration(
                    color: i == _index ? colors.focusBorder : colors.divider,
                    borderRadius: BorderRadius.circular(999),
                  ),
                ),
            ],
          ),
          const SizedBox(height: 16),
          AppButton(
            label: isLast ? l10n.getStarted : l10n.continueLabel,
            trailingIcon: Icons.arrow_forward_rounded,
            onPressed: () => _next(slides.length),
          ),
        ],
      ),
    );
  }
}
