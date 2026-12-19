import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme/app_semantic_colors.dart';
import '../../core/widgets/widgets.dart';
import '../../l10n/generated/app_localizations.dart';
import '../auth/application/auth_controller.dart';
import '../moderation/application/moderation_models.dart';
import '../moderation/moderation_actions.dart';
import '../profile/widgets/profile_content.dart';
import 'application/group_controller.dart';
import 'application/messaging_models.dart';
import 'application/messaging_error_text.dart';
import 'application/messaging_format.dart';

class GroupChatScreen extends ConsumerStatefulWidget {
  const GroupChatScreen({super.key, required this.groupId});

  final String groupId;

  @override
  ConsumerState<GroupChatScreen> createState() => _GroupChatScreenState();
}

class _GroupChatScreenState extends ConsumerState<GroupChatScreen> {
  final TextEditingController _textController = TextEditingController();
  final ScrollController _scrollController = ScrollController();

  @override
  void initState() {
    super.initState();
    _scrollController.addListener(_onScroll);
    Future<void>.microtask(() {
      if (mounted) {
        ref
            .read(groupChatControllerProvider(widget.groupId).notifier)
            .load();
      }
    });
  }

  @override
  void dispose() {
    _scrollController.removeListener(_onScroll);
    _scrollController.dispose();
    _textController.dispose();
    super.dispose();
  }

  void _onScroll() {
    if (!_scrollController.hasClients) {
      return;
    }
    final position = _scrollController.position;
    if (position.maxScrollExtent > 0 &&
        position.pixels >= position.maxScrollExtent - 80) {
      unawaited(
        ref
            .read(groupChatControllerProvider(widget.groupId).notifier)
            .loadOlder(),
      );
    }
  }

  void _back() {
    if (context.canPop()) {
      context.pop();
    } else {
      context.go('/home');
    }
  }

  Future<void> _send() async {
    final text = _textController.text.trim();
    if (text.isEmpty) {
      return;
    }
    final controller = ref.read(
      groupChatControllerProvider(widget.groupId).notifier,
    );
    final error = await controller.sendMessage(text);
    if (!mounted) {
      return;
    }
    if (error == null) {
      _textController.clear();
      setState(() {});
      if (_scrollController.hasClients) {
        _scrollController.animateTo(
          0,
          duration: const Duration(milliseconds: 180),
          curve: Curves.easeOut,
        );
      }
    } else {
      _showError(error);
    }
  }

  Future<void> _confirmDelete(ChatMessage message) async {
    final l10n = AppLocalizations.of(context);
    final scheme = Theme.of(context).colorScheme;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(l10n.deleteMessageTitle),
        content: Text(l10n.deleteMessageConfirm),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(false),
            child: Text(l10n.cancelDialogButton),
          ),
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(true),
            style: TextButton.styleFrom(foregroundColor: scheme.error),
            child: Text(l10n.deleteMessageButton),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) {
      return;
    }
    final error = await ref
        .read(groupChatControllerProvider(widget.groupId).notifier)
        .deleteMessage(message.id);
    if (!mounted) {
      return;
    }
    if (error != null) {
      _showError(error);
    }
  }

  void _showError(Object error) {
    final l10n = AppLocalizations.of(context);
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(
        SnackBar(content: Text(messagingErrorMessage(l10n, error))),
      );
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final colors = context.appColors;
    final state = ref.watch(groupChatControllerProvider(widget.groupId));
    final userId = ref.watch(authControllerProvider).user?.id ?? '';
    final group = state.group;
    final canSend = _textController.text.trim().isNotEmpty && !state.sending;

    return AppScaffold(
      scrollable: false,
      padding: EdgeInsets.zero,
      resizeToAvoidBottomInset: true,
      body: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 4, 12, 4),
            child: AppTopBar(
              onBack: _back,
              titleWidget: Row(
                children: [
                  ProfileAvatar(
                    displayName: group?.title ?? '',
                    avatarUrl: group?.avatarUrl,
                    size: 38,
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(
                          group?.title ?? l10n.groupsTab,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: theme.textTheme.titleSmall?.copyWith(
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                        const SizedBox(height: 1),
                        Text(
                          group == null
                              ? ''
                              : l10n.memberCount(group.memberCount),
                          maxLines: 1,
                          style: theme.textTheme.labelSmall?.copyWith(
                            color: scheme.onSurfaceVariant,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ],
                    ),
                  ),
                  if (group != null)
                    IconButton(
                      tooltip: l10n.groupDetailsTitle,
                      icon: const Icon(Icons.info_outline_rounded),
                      onPressed: () =>
                          context.push('/groups/${widget.groupId}/details'),
                    ),
                ],
              ),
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
          Expanded(child: _buildMessages(l10n, state, userId)),
          Container(
            decoration: BoxDecoration(
              color: scheme.surface,
              border: Border(top: BorderSide(color: colors.divider)),
            ),
            padding: const EdgeInsets.fromLTRB(12, 8, 12, 8),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                Expanded(
                  child: AppTextField(
                    controller: _textController,
                    hintText: l10n.messageHint,
                    minLines: 1,
                    maxLines: 4,
                    textCapitalization: TextCapitalization.sentences,
                    onChanged: (_) => setState(() {}),
                  ),
                ),
                const SizedBox(width: 8),
                IconButton.filled(
                  onPressed: canSend ? _send : null,
                  tooltip: l10n.sendMessageButton,
                  style: IconButton.styleFrom(
                    backgroundColor: scheme.primary,
                    foregroundColor: scheme.onPrimary,
                    disabledBackgroundColor:
                        scheme.primary.withValues(alpha: 0.35),
                    disabledForegroundColor:
                        scheme.onPrimary.withValues(alpha: 0.7),
                    minimumSize: const Size(48, 48),
                  ),
                  icon: state.sending
                      ? AppSpinner(size: 20, color: scheme.onPrimary)
                      : const Icon(Icons.send_rounded),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildMessages(
    AppLocalizations l10n,
    GroupChatState state,
    String userId,
  ) {
    switch (state.status) {
      case GroupLoadStatus.initial:
      case GroupLoadStatus.loading:
        return AppLoadingState(message: l10n.chatLoading);
      case GroupLoadStatus.error:
        return AppEmptyState(
          icon: Icons.error_outline_rounded,
          title: l10n.chatLoadFailed,
          message: messagingErrorMessage(l10n, state.error),
          actionLabel: l10n.retryButton,
          onAction: () {
            ref.read(groupChatControllerProvider(widget.groupId).notifier).load();
          },
        );
      case GroupLoadStatus.success:
        if (state.messages.isEmpty) {
          return AppEmptyState(
            icon: Icons.chat_bubble_outline_rounded,
            title: l10n.chatEmptyTitle,
            message: l10n.chatEmptyMessage,
          );
        }
        final itemCount =
            state.messages.length + (state.loadingOlder ? 1 : 0);
        return ListView.builder(
          controller: _scrollController,
          reverse: true,
          keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
          itemCount: itemCount,
          itemBuilder: (context, index) {
            if (index >= state.messages.length) {
              return const Padding(
                padding: EdgeInsets.symmetric(vertical: 12),
                child: Center(child: AppSpinner(size: 20)),
              );
            }
            final message = state.messages[index];
            final isMine = message.isMine(userId);
            return _MessageBubble(
              key: ValueKey(message.id),
              message: message,
              isMine: isMine,
              senderName: isMine ? null : message.sender.displayName,
              onLongPress: message.deleted
                  ? null
                  : isMine
                      ? () => _confirmDelete(message)
                      : () => openReportScreen(
                            context,
                            targetType: ReportTargetType.message,
                            targetId: message.id,
                          ),
            );
          },
        );
    }
  }
}

class _MessageBubble extends StatelessWidget {
  const _MessageBubble({
    super.key,
    required this.message,
    required this.isMine,
    this.senderName,
    this.onLongPress,
  });

  final ChatMessage message;
  final bool isMine;
  final String? senderName;
  final VoidCallback? onLongPress;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final colors = context.appColors;
    final maxBubbleWidth = MediaQuery.sizeOf(context).width * 0.76;

    final bubble = Container(
      constraints: BoxConstraints(maxWidth: maxBubbleWidth),
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      decoration: BoxDecoration(
        color: isMine ? scheme.primary : colors.cardBackground,
        border: isMine ? null : Border.all(color: colors.surfaceBorder),
        borderRadius: BorderRadius.only(
          topLeft: const Radius.circular(18),
          topRight: const Radius.circular(18),
          bottomLeft: Radius.circular(isMine ? 18 : 4),
          bottomRight: Radius.circular(isMine ? 4 : 18),
        ),
      ),
      child: message.deleted
          ? Text(
              l10n.messageDeleted,
              style: theme.textTheme.bodyMedium?.copyWith(
                color: isMine
                    ? scheme.onPrimary.withValues(alpha: 0.85)
                    : scheme.onSurfaceVariant,
                fontStyle: FontStyle.italic,
              ),
            )
          : Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (!isMine && senderName != null) ...[
                  Text(
                    senderName!,
                    style: theme.textTheme.labelSmall?.copyWith(
                      color: scheme.primary,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  const SizedBox(height: 2),
                ],
                Text(
                  message.body ?? '',
                  style: theme.textTheme.bodyMedium?.copyWith(
                    color: isMine ? scheme.onPrimary : scheme.onSurface,
                    height: 1.3,
                  ),
                ),
              ],
            ),
    );

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Column(
        crossAxisAlignment:
            isMine ? CrossAxisAlignment.end : CrossAxisAlignment.start,
        children: [
          GestureDetector(
            onLongPress: onLongPress,
            child: bubble,
          ),
          const SizedBox(height: 2),
          Text(
            formatClockTime(context, message.createdAt),
            style: theme.textTheme.labelSmall?.copyWith(
              color: scheme.onSurfaceVariant,
            ),
          ),
        ],
      ),
    );
  }
}