import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/widgets/widgets.dart';
import '../../l10n/generated/app_localizations.dart';
import '../exchange/widgets/send_lemon_button.dart';
import '../moderation/application/moderation_models.dart';
import '../moderation/moderation_actions.dart';
import 'application/profile_controller.dart';
import 'profile_error_text.dart';
import 'widgets/profile_content.dart';
import 'widgets/send_message_button.dart';

/// Public profile screen for another registered user (FR-08, FR-09, FR-11).
///
/// The API returns only permitted public fields and answers 404 for blocked,
/// suspended, deleted, or unknown profiles; this screen shows the same "not
/// available" state in every one of those cases.
class PublicProfileScreen extends ConsumerWidget {
  const PublicProfileScreen({super.key, required this.username});

  final String username;

  void _back(BuildContext context) {
    if (context.canPop()) {
      context.pop();
    } else {
      context.go('/home');
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final profileAsync = ref.watch(publicProfileProvider(username));

    final Widget body = profileAsync.when(
      loading: () => Padding(
        padding: const EdgeInsets.only(top: 48),
        child: AppLoadingState(message: l10n.profileLoading),
      ),
      error: (error, _) => Padding(
        padding: const EdgeInsets.only(top: 40),
        child: AppEmptyState(
          icon: Icons.person_off_outlined,
          title: l10n.profileLoadFailed,
          message: profileErrorMessage(l10n, error),
          actionLabel: l10n.retryButton,
          onAction: () => ref.invalidate(publicProfileProvider(username)),
        ),
      ),
      data: (profile) => ProfileContent(
        profile: profile,
        action: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            // Connected users can message each other. Others get the Lemon
            // Exchange action instead; blocked profiles never reach this view.
            if (profile.canMessage)
              SendMessageButton(userId: profile.id)
            else
              SendLemonButton(
                recipientId: profile.id,
                recipientName: profile.displayName,
              ),
            const SizedBox(height: 10),
            Row(
              children: [
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: () => openReportScreen(
                      context,
                      targetType: ReportTargetType.user,
                      targetId: profile.id,
                    ),
                    icon: const Icon(Icons.flag_outlined, size: 18),
                    label: Text(l10n.moderationReportUserAction),
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: () async {
                      final blocked = await confirmBlockUser(
                        context,
                        ref,
                        userId: profile.id,
                        displayName: profile.displayName,
                      );
                      if (blocked && context.mounted) {
                        if (context.canPop()) {
                          context.pop();
                        } else {
                          context.go('/home');
                        }
                      }
                    },
                    icon: const Icon(Icons.block_outlined, size: 18),
                    label: Text(l10n.moderationBlockUserAction),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );

    return AppScaffold(
      appBar: AppBar(
        leading: AppIconButton(
          icon: Icons.arrow_back_rounded,
          tooltip: MaterialLocalizations.of(context).backButtonTooltip,
          onPressed: () => _back(context),
        ),
        title: Text(
          l10n.profileTitle,
          style: theme.textTheme.titleMedium?.copyWith(
            fontWeight: FontWeight.w700,
          ),
        ),
        centerTitle: false,
        titleSpacing: 4,
      ),
      body: body,
    );
  }
}
