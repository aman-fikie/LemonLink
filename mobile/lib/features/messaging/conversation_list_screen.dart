import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme/app_semantic_colors.dart';
import '../../core/widgets/widgets.dart';
import '../../l10n/generated/app_localizations.dart';
import '../auth/application/auth_controller.dart';
import '../profile/widgets/profile_content.dart';
import 'application/messaging_controller.dart';
import 'application/messaging_error_text.dart';
import 'application/messaging_format.dart';
import 'application/messaging_models.dart';
import 'widgets/new_chat_sheet.dart';

/// Messages tab: list of private conversations with last message, unread
/// count, online indicator, and a New message action limited to connections.
class ConversationListScreen extends ConsumerStatefulWidget {
  const ConversationListScreen({super.key, this.active = true});

  /// True while the Messages tab is selected. Loading starts the first time
  /// the tab becomes active.
  final bool active;

  @override
  ConsumerState<ConversationListScreen> createState() =>
      _ConversationListScreenState();
}

class _ConversationListScreenState
    extends ConsumerState<ConversationListScreen> {
  bool _started = false;

  @override
  void initState() {
    super.initState();
    if (widget.active) {
      _start();
    }
  }

  @override
  void didUpdateWidget(covariant ConversationListScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.active && !oldWidget.active) {
      if (!_started) {
        _start();
      } else {
        Future<void>.microtask(() {
          if (mounted) {
            ref.read(conversationListControllerProvider.notifier).load(
                  silent: true,
                );
          }
        });
      }
    }
  }

  void _start() {
    _started = true;
    Future<void>.microtask(() {
      if (mounted) {
        ref.read(conversationListControllerProvider.notifier).load();
      }
    });
  }

  Future<void> _openNewChat() async {
    final conversation = await showModalBottomSheet<Conversation>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Theme.of(context).colorScheme.surface,
      builder: (_) => const NewChatSheet(),
    );
    if (!mounted || conversation == null) {
      return;
    }
    await context.push('/chats/${conversation.id}');
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final state = ref.watch(conversationListControllerProvider);
    final currentUserId = ref.watch(authControllerProvider).user?.id ?? '';

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(20, 12, 12, 4),
          child: AppSectionHeader(
            title: l10n.messagesTab,
            actionLabel: l10n.newMessageButton,
            onAction: _openNewChat,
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
    ConversationListState state,
    String currentUserId,
  ) {
    switch (state.status) {
      case MessagingLoadStatus.initial:
        return const SizedBox.shrink();
      case MessagingLoadStatus.loading:
        return AppLoadingState(message: l10n.messagesLoading);
      case MessagingLoadStatus.error:
        return AppEmptyState(
          icon: Icons.error_outline_rounded,
          title: l10n.messagesLoadFailed,
          message: messagingErrorMessage(l10n, state.error),
          actionLabel: l10n.retryButton,
          onAction: () {
            ref.read(conversationListControllerProvider.notifier).load();
          },
        );
      case MessagingLoadStatus.success:
        if (state.conversations.isEmpty) {
          return AppEmptyState(
            icon: Icons.forum_outlined,
            title: l10n.messagesEmptyTitle,
            message: l10n.messagesEmptyMessage,
            actionLabel: l10n.newMessageButton,
            onAction: _openNewChat,
          );
        }
        return RefreshIndicator(
          onRefresh: () => ref
              .read(conversationListControllerProvider.notifier)
              .load(silent: true),
          child: ListView.separated(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.fromLTRB(20, 8, 20, 24),
            itemCount: state.conversations.length,
            separatorBuilder: (_, __) => const SizedBox(height: 12),
            itemBuilder: (context, index) {
              final conversation = state.conversations[index];
              return _ConversationTile(
                conversation: conversation,
                currentUserId: currentUserId,
                onTap: () => context.push('/chats/${conversation.id}'),
              );
            },
          ),
        );
    }
  }
}

class _ConversationTile extends StatelessWidget {
  const _ConversationTile({
    required this.conversation,
    required this.currentUserId,
    required this.onTap,
  });

  final Conversation conversation;
  final String currentUserId;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final colors = context.appColors;
    final other = conversation.otherUser;
    final last = conversation.lastMessage;

    final String preview;
    if (last == null) {
      preview = l10n.conversationNoMessages;
    } else if (last.deleted) {
      preview = l10n.messageDeletedPreview;
    } else {
      final body = last.body ?? '';
      preview = last.senderId == currentUserId
          ? '${l10n.youPrefix}$body'
          : body;
    }

    return AppCard(
      padding: const EdgeInsets.all(12),
      onTap: onTap,
      child: Row(
        children: [
          Stack(
            clipBehavior: Clip.none,
            children: [
              ProfileAvatar(
                displayName: other.displayName,
                avatarUrl: other.avatarUrl,
                size: 52,
              ),
              if (other.online)
                Positioned(
                  right: 0,
                  bottom: 0,
                  child: Container(
                    width: 14,
                    height: 14,
                    decoration: BoxDecoration(
                      color: colors.focusBorder,
                      shape: BoxShape.circle,
                      border: Border.all(color: scheme.surface, width: 2),
                    ),
                  ),
                ),
            ],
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
                        other.displayName,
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
                    if (conversation.unreadCount > 0) ...[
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
                          conversation.unreadCount > 99
                              ? '99+'
                              : '${conversation.unreadCount}',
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
