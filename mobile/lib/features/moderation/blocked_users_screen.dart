import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/widgets/widgets.dart';
import '../../l10n/generated/app_localizations.dart';
import '../profile/widgets/profile_content.dart';
import 'application/moderation_controller.dart';
import 'application/moderation_models.dart';
import 'moderation_actions.dart';
import 'moderation_error_text.dart';

/// List of users blocked by the signed-in account with an unblock action.
class BlockedUsersScreen extends ConsumerWidget {
  const BlockedUsersScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final blockedAsync = ref.watch(blockedUsersProvider);

    return AppScaffold(
      scrollable: false,
      appBar: AppBar(title: Text(l10n.moderationBlockedUsersTitle)),
      body: blockedAsync.when(
        loading: () =>
            AppLoadingState(message: l10n.moderationBlockedUsersTitle),
        error: (error, _) => AppEmptyState(
          icon: Icons.error_outline_rounded,
          title: l10n.moderationBlockedUsersLoadFailed,
          message: moderationErrorMessage(l10n, error),
          actionLabel: l10n.retryButton,
          onAction: () => ref.invalidate(blockedUsersProvider),
        ),
        data: (page) {
          if (page.items.isEmpty) {
            return AppEmptyState(
              icon: Icons.block_outlined,
              title: l10n.moderationBlockedUsersEmptyTitle,
              message: l10n.moderationBlockedUsersEmptyMessage,
            );
          }
          return RefreshIndicator(
            onRefresh: () async => ref.invalidate(blockedUsersProvider),
            child: ListView.separated(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
              itemCount: page.items.length,
              separatorBuilder: (_, __) => const SizedBox(height: 8),
              itemBuilder: (context, index) {
                final user = page.items[index];
                return _BlockedUserTile(user: user);
              },
            ),
          );
        },
      ),
    );
  }
}

class _BlockedUserTile extends ConsumerWidget {
  const _BlockedUserTile({required this.user});

  final BlockedUser user;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    return AppCard(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      child: Row(
        children: [
          ProfileAvatar(
            displayName: user.displayName,
            avatarUrl: user.avatarUrl,
            size: 44,
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  user.displayName,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: theme.textTheme.titleSmall?.copyWith(
                    fontWeight: FontWeight.w700,
                  ),
                ),
                Text(
                  '@${user.username}',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: theme.textTheme.bodySmall,
                ),
              ],
            ),
          ),
          TextButton(
            onPressed: () => confirmUnblockUser(
              context,
              ref,
              userId: user.id,
              displayName: user.displayName,
            ),
            child: Text(l10n.moderationUnblockAction),
          ),
        ],
      ),
    );
  }
}
