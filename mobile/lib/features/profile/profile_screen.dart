import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/widgets/widgets.dart';
import '../../l10n/generated/app_localizations.dart';
import '../auth/application/auth_controller.dart';
import 'application/profile_controller.dart';
import 'application/profile_models.dart';
import 'profile_error_text.dart';
import 'widgets/profile_content.dart';

/// Own profile tab shown inside the home shell (FR-06, FR-07).
///
/// Loads GET /profiles/me and shows loading, error, empty (error), and success
/// states. The Edit profile button opens the protected edit screen.
class ProfileScreen extends ConsumerStatefulWidget {
  const ProfileScreen({super.key});

  @override
  ConsumerState<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends ConsumerState<ProfileScreen> {
  @override
  void initState() {
    super.initState();
    Future<void>.microtask(() {
      if (mounted) {
        ref.read(profileControllerProvider.notifier).loadMyProfile();
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final state = ref.watch(profileControllerProvider);
    final isModerator = ref.watch(
      authControllerProvider.select((auth) => auth.user?.role == 'moderator'),
    );

    final Widget content;
    switch (state.status) {
      case ProfileLoadStatus.initial:
      case ProfileLoadStatus.loading:
        content = AppLoadingState(message: l10n.profileLoading);
      case ProfileLoadStatus.error:
        content = AppEmptyState(
          icon: Icons.cloud_off_rounded,
          title: l10n.profileLoadFailed,
          message: profileErrorMessage(l10n, state.error),
          actionLabel: l10n.retryButton,
          onAction: () =>
              ref.read(profileControllerProvider.notifier).loadMyProfile(),
        );
      case ProfileLoadStatus.success:
        final profile = state.profile;
        if (profile == null) {
          content = AppEmptyState(
            icon: Icons.person_off_outlined,
            title: l10n.profileLoadFailed,
            actionLabel: l10n.retryButton,
            onAction: () =>
                ref.read(profileControllerProvider.notifier).loadMyProfile(),
          );
        } else {
          content = ProfileContent(
            profile: profile,
            action: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                AppButton(
                  label: l10n.editProfileButton,
                  icon: Icons.edit_outlined,
                  variant: AppButtonVariant.secondary,
                  onPressed: () => context.push('/profile/edit'),
                ),
                const SizedBox(height: 10),
                AppButton(
                  label: l10n.settingsTitle,
                  icon: Icons.settings_outlined,
                  variant: AppButtonVariant.secondary,
                  onPressed: () => context.push('/settings'),
                ),
                const SizedBox(height: 10),
                AppButton(
                  label: l10n.notificationsTitle,
                  icon: Icons.notifications_none_rounded,
                  variant: AppButtonVariant.secondary,
                  onPressed: () => context.push('/notifications'),
                ),
                const SizedBox(height: 10),
                AppButton(
                  label: l10n.moderationBlockedUsersTitle,
                  icon: Icons.block_outlined,
                  variant: AppButtonVariant.secondary,
                  onPressed: () => context.push('/blocked-users'),
                ),
                const SizedBox(height: 10),
                AppButton(
                  label: l10n.moderationMyReportsTitle,
                  icon: Icons.flag_outlined,
                  variant: AppButtonVariant.secondary,
                  onPressed: () => context.push('/reports/mine'),
                ),
                if (isModerator) ...[
                  const SizedBox(height: 10),
                  AppButton(
                    label: l10n.moderationPanelTitle,
                    icon: Icons.shield_outlined,
                    variant: AppButtonVariant.secondary,
                    onPressed: () => context.push('/moderation'),
                  ),
                ],
              ],
            ),
          );
        }
    }

    return SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(20, 12, 20, 24),
      child: Align(
        alignment: Alignment.topCenter,
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 600),
          child: content,
        ),
      ),
    );
  }
}
