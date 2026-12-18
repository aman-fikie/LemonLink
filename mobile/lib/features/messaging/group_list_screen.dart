import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/widgets/widgets.dart';
import '../../l10n/generated/app_localizations.dart';
import '../auth/application/auth_controller.dart';
import '../profile/widgets/profile_content.dart';
import 'application/group_controller.dart';
import 'application/group_models.dart';
import 'application/messaging_error_text.dart';
import 'application/messaging_format.dart';
import 'widgets/create_group_sheet.dart';

class GroupListScreen extends ConsumerStatefulWidget {
  const GroupListScreen({super.key, this.active = true});

  final bool active;

  @override
  ConsumerState<GroupListScreen> createState() => _GroupListScreenState();
}

class _GroupListScreenState extends ConsumerState<GroupListScreen> {
  bool _started = false;

  @override
  void initState() {
    super.initState();
    if (widget.active) {
      _start();
    }
  }

  @override
  void didUpdateWidget(covariant GroupListScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.active && !oldWidget.active) {
      if (!_started) {
        _start();
      } else {
        Future<void>.microtask(() {
          if (mounted) {
            ref.read(groupListControllerProvider.notifier).load(silent: true);
          }
        });
      }
    }
  }

  void _start() {
    _started = true;
    Future<void>.microtask(() {
      if (mounted) {
        ref.read(groupListControllerProvider.notifier).load();
      }
    });
  }

  Future<void> _openCreateGroup() async {
    final group = await showModalBottomSheet<Group>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Theme.of(context).colorScheme.surface,
      builder: (_) => const CreateGroupSheet(),
    );
    if (!mounted || group == null) {
      return;
    }
    await context.push('/groups/${group.id}');
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final state = ref.watch(groupListControllerProvider);
    final currentUserId = ref.watch(authControllerProvider).user?.id ?? '';

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(20, 12, 12, 4),
          child: AppSectionHeader(
            title: l10n.groupsTab,
            actionLabel: l10n.newGroupButton,
            onAction: _openCreateGroup,
          ),
        ),
        if (!state.realtimeConnected)
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 4, 20, 4),
            child: AppMessageBanner(
              type: AppMessageBannerType.info,
              message: l10n.realtimeReconnecting,
            ),
          ),
        Expanded(child: _buildBody(l10n, state, currentUserId)),
      ],
    );
  }

  Widget _buildBody(
    AppLocalizations l10n,
    GroupListState state,
    String currentUserId,
  ) {
    switch (state.status) {
      case GroupLoadStatus.initial:
        return const SizedBox.shrink();
      case GroupLoadStatus.loading:
        return AppLoadingState(message: l10n.groupsLoading);
      case GroupLoadStatus.error:
        return AppEmptyState(
          icon: Icons.error_outline_rounded,
          title: l10n.groupsLoadFailed,
          message: messagingErrorMessage(l10n, state.error),
          actionLabel: l10n.retryButton,
          onAction: () {
            ref.read(groupListControllerProvider.notifier).load();
          },
        );
      case GroupLoadStatus.success:
        if (state.groups.isEmpty) {
          return AppEmptyState(
            icon: Icons.groups_outlined,
            title: l10n.groupsEmptyTitle,
            message: l10n.groupsEmptyMessage,
            actionLabel: l10n.newGroupButton,
            onAction: _openCreateGroup,
          );
        }
        return RefreshIndicator(
          onRefresh: () =>
              ref.read(groupListControllerProvider.notifier).load(silent: true),
          child: ListView.separated(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.fromLTRB(20, 8, 20, 24),
            itemCount: state.groups.length,
            separatorBuilder: (_, __) => const SizedBox(height: 12),
            itemBuilder: (context, index) {
              final group = state.groups[index];
              return _GroupTile(
                group: group,
                onTap: () => context.push('/groups/${group.id}'),
              );
            },
          ),
        );
    }
  }
}

class _GroupTile extends StatelessWidget {
  const _GroupTile({required this.group, required this.onTap});

  final Group group;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final last = group.lastMessage;

    final String preview;
    if (last == null) {
      preview = l10n.conversationNoMessages;
    } else if (last.deleted) {
      preview = l10n.messageDeletedPreview;
    } else {
      preview = last.body ?? '';
    }

    return AppCard(
      padding: const EdgeInsets.all(12),
      onTap: onTap,
      child: Row(
        children: [
          ProfileAvatar(
            displayName: group.title,
            avatarUrl: group.avatarUrl,
            size: 52,
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        group.title,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: theme.textTheme.titleSmall?.copyWith(
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ),
                    if (last != null) ...[
                      const SizedBox(width: 8),
                      Text(
                        formatConversationTime(context, last.createdAt),
                        style: theme.textTheme.labelSmall?.copyWith(
                          color: scheme.onSurfaceVariant,
                        ),
                      ),
                    ],
                  ],
                ),
                const SizedBox(height: 4),
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        preview,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: theme.textTheme.bodySmall?.copyWith(
                          color: scheme.onSurfaceVariant,
                          fontStyle:
                              last?.deleted == true ? FontStyle.italic : null,
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Text(
                      l10n.memberCount(group.memberCount),
                      style: theme.textTheme.labelSmall?.copyWith(
                        color: scheme.onSurfaceVariant,
                      ),
                    ),
                    if (group.unreadCount > 0) ...[
                      const SizedBox(width: 8),
                      Container(
                        constraints: const BoxConstraints(minWidth: 22),
                        padding: const EdgeInsets.symmetric(
                          horizontal: 6,
                          vertical: 2,
                        ),
                        decoration: BoxDecoration(
                          color: scheme.primary,
                          borderRadius: BorderRadius.circular(999),
                        ),
                        child: Text(
                          group.unreadCount > 99 ? '99+' : '${group.unreadCount}',
                          textAlign: TextAlign.center,
                          style: theme.textTheme.labelSmall?.copyWith(
                            color: scheme.onPrimary,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                      ),
                    ],
                  ],
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}