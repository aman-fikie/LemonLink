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
import 'application/calls_controller.dart';
import 'application/calls_error_text.dart';
import 'application/messaging_controller.dart';
import 'application/messaging_error_text.dart';
import 'application/messaging_format.dart';
import 'application/messaging_models.dart';

/// Private chat screen: history (newest at the bottom, older pages load on
/// scroll), message bubbles, timestamps, delivery/read indicators, online
/// status, tombstones, and delete-own-message controls.
class ChatScreen extends ConsumerStatefulWidget {
  const ChatScreen({super.key, required this.conversationId});

  final String conversationId;

  @override
  ConsumerState<ChatScreen> createState() => _ChatScreenState();
}

class _ChatScreenState extends ConsumerState<ChatScreen> {
  final TextEditingController _textController = TextEditingController();
  final ScrollController _scrollController = ScrollController();

  @override
  void initState() {
    super.initState();
    _scrollController.addListener(_onScroll);
    Future<void>.microtask(() {
      if (mounted) {
        ref.read(chatControllerProvider(widget.conversationId).notifier).load();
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
            .read(chatControllerProvider(widget.conversationId).notifier)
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

  Future<void> _startCall(bool video) async {
    final chatState = ref.read(chatControllerProvider(widget.conversationId));
    final otherId = chatState.conversation?.otherUser.id;
    if (otherId == null || otherId.isEmpty) {
      return;
    }
    final other = chatState.conversation?.otherUser;
    final controller = ref.read(callControllerProvider.notifier);
    final call = await controller.startCall(
      calleeId: otherId,
      video: video,
      calleeName: other?.displayName,
      calleeAvatarUrl: other?.avatarUrl,
    );
    if (!mounted) {
      return;
    }
    if (call == null) {
      final l10n = AppLocalizations.of(context);
      final callState = ref.read(callControllerProvider);
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(
          SnackBar(
            content: Text(callErrorMessage(l10n, callState.error)),
          ),
        );
      return;
    }
    await context.push('/calls/${call.id}');
  }

  Future<void> _send() async {
    final text = _textController.text.trim();
    if (text.isEmpty) {
      return;
    }
    _textController.clear();
    setState(() {});
    final controller = ref.read(
      chatControllerProvider(widget.conversationId).notifier,
    );
    final error = await controller.sendMessage(text);
    if (!mounted) {
      return;
    }
    if (error == null) {
      if (_scrollController.hasClients) {
        _scrollController.animateTo(
          0,
          duration: const Duration(milliseconds: 180),
          curve: Curves.easeOut,
        );
      }
    } else {
      final failed = _failedMessageWithBody(text);
      _showError(
        error,
        onRetry: failed == null ? null : () => _retryMessage(failed),
      );
    }
  }

  ChatMessage? _failedMessageWithBody(String body) {
    final messages = ref
        .read(chatControllerProvider(widget.conversationId))
        .messages;
    for (final message in messages) {
      if (message.isMine(message.sender.id) &&
          message.status == MessageDeliveryStatus.failed &&
          message.body == body) {
        return message;
      }
    }
    return null;
  }

  Future<void> _retryMessage(ChatMessage message) async {
    final controller = ref.read(
      chatControllerProvider(widget.conversationId).notifier,
    );
    final error = await controller.retryMessage(message);
    if (!mounted) {
      return;
    }
    if (error != null) {
      final failed = _failedMessageWithBody(message.body ?? '');
      _showError(
        error,
        onRetry: failed == null ? null : () => _retryMessage(failed),
      );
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
        .read(chatControllerProvider(widget.conversationId).notifier)
        .deleteMessage(message.id);
    if (!mounted) {
      return;
    }
    if (error != null) {
      _showError(error);
    }
  }

  void _showError(Object error, {VoidCallback? onRetry}) {
    final l10n = AppLocalizations.of(context);
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(
        SnackBar(
          content: Text(messagingErrorMessage(l10n, error)),
          action: onRetry == null
              ? null
              : SnackBarAction(label: l10n.retryButton, onPressed: onRetry),
        ),
      );
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final colors = context.appColors;
    final state = ref.watch(chatControllerProvider(widget.conversationId));
    final userId = ref.watch(authControllerProvider).user?.id ?? '';
    final other = state.conversation?.otherUser;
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
              trailing: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  IconButton(
                    onPressed: () => _startCall(false),
                    icon: const Icon(Icons.call_rounded),
                    tooltip: l10n.audioCallButton,
                  ),
                  IconButton(
                    onPressed: () => _startCall(true),
                    icon: const Icon(Icons.videocam_rounded),
                    tooltip: l10n.videoCallButton,
                  ),
                ],
              ),
              titleWidget: Row(
                children: [
                  ProfileAvatar(
                    displayName: other?.displayName ?? '',
                    avatarUrl: other?.avatarUrl,
                    size: 38,
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(
                          other?.displayName ?? l10n.messagesTab,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: theme.textTheme.titleSmall?.copyWith(
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                        const SizedBox(height: 1),
                        Text(
                          other?.online == true
                              ? l10n.onlineStatus
                              : l10n.offlineStatus,
                          maxLines: 1,
                          style: theme.textTheme.labelSmall?.copyWith(
                            color: other?.online == true
                                ? colors.link
                                : scheme.onSurfaceVariant,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ],
                    ),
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
    ChatState state,
    String userId,
  ) {
    switch (state.status) {
      case MessagingLoadStatus.initial:
      case MessagingLoadStatus.loading:
        return AppLoadingState(message: l10n.chatLoading);
      case MessagingLoadStatus.error:
        return AppEmptyState(
          icon: Icons.error_outline_rounded,
          title: l10n.chatLoadFailed,
          message: messagingErrorMessage(l10n, state.error),
          actionLabel: l10n.retryButton,
          onAction: () {
            ref
                .read(chatControllerProvider(widget.conversationId).notifier)
                .load();
          },
        );
      case MessagingLoadStatus.success:
        if (state.messages.isEmpty) {
          return AppEmptyState(
            icon: Icons.chat_bubble_outline_rounded,
            title: l10n.chatEmptyTitle,
            message: l10n.chatEmptyMessage,
          );
        }
        final itemCount = state.messages.length + (state.loadingOlder ? 1 : 0);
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
            if (message.type == 'system' &&
                message.metadata?['kind'] == 'call') {
              return _CallHistoryItem(
                key: ValueKey(message.id),
                message: message,
                l10n: l10n,
              );
            }
            final isMine = message.isMine(userId);
            return _MessageBubble(
              key: ValueKey(message.id),
              message: message,
              isMine: isMine,
              onRetry: isMine && message.status == MessageDeliveryStatus.failed
                  ? () => _retryMessage(message)
                  : null,
              onLongPress: message.deleted || message.isLocal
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
    this.onLongPress,
    this.onRetry,
  });

  final ChatMessage message;
  final bool isMine;
  final VoidCallback? onLongPress;
  final VoidCallback? onRetry;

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
          : Text(
              message.body ?? '',
              style: theme.textTheme.bodyMedium?.copyWith(
                color: isMine ? scheme.onPrimary : scheme.onSurface,
                height: 1.3,
              ),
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
          Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                formatClockTime(context, message.createdAt),
                style: theme.textTheme.labelSmall?.copyWith(
                  color: scheme.onSurfaceVariant,
                ),
              ),
              if (isMine && !message.deleted) ...[
                const SizedBox(width: 4),
                _DeliveryIndicator(
                  status: message.status,
                  onRetry: onRetry,
                ),
              ],
            ],
          ),
        ],
      ),
    );
  }
}

class _DeliveryIndicator extends StatelessWidget {
  const _DeliveryIndicator({required this.status, this.onRetry});

  final MessageDeliveryStatus status;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final scheme = Theme.of(context).colorScheme;
    final colors = context.appColors;

    final String label;
    final IconData icon;
    final Color color;
    switch (status) {
      case MessageDeliveryStatus.sending:
        label = l10n.messageStatusSending;
        icon = Icons.schedule_rounded;
        color = scheme.onSurfaceVariant;
      case MessageDeliveryStatus.sent:
        label = l10n.messageStatusSent;
        icon = Icons.check_rounded;
        color = scheme.onSurfaceVariant;
      case MessageDeliveryStatus.delivered:
        label = l10n.messageStatusDelivered;
        icon = Icons.done_all_rounded;
        color = scheme.onSurfaceVariant;
      case MessageDeliveryStatus.read:
        label = l10n.messageStatusRead;
        icon = Icons.done_all_rounded;
        color = colors.link;
      case MessageDeliveryStatus.failed:
        label = l10n.messageStatusFailed;
        icon = Icons.error_outline_rounded;
        color = scheme.error;
    }

    final indicator = Tooltip(
      message: label,
      child: Icon(icon, size: 16, color: color, semanticLabel: label),
    );
    if (status == MessageDeliveryStatus.failed && onRetry != null) {
      return Semantics(
        button: true,
        label: label,
        child: InkWell(
          onTap: onRetry,
          borderRadius: BorderRadius.circular(8),
          child: Padding(
            padding: const EdgeInsets.all(4),
            child: indicator,
          ),
        ),
      );
    }
    return indicator;
  }
}

class _CallHistoryItem extends StatelessWidget {
  const _CallHistoryItem({
    super.key,
    required this.message,
    required this.l10n,
  });

  final ChatMessage message;
  final AppLocalizations l10n;

  String _formatDuration(int seconds) {
    final minutes = (seconds ~/ 60).toString().padLeft(2, '0');
    final remainder = (seconds % 60).toString().padLeft(2, '0');
    return '$minutes:$remainder';
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final metadata = message.metadata ?? const <String, dynamic>{};
    final isVideo = metadata['callType'] == 'video';
    final status = (metadata['status'] as String?) ?? 'completed';
    final startedAt = (metadata['startedAt'] as String?) ?? message.createdAt;
    final durationSeconds = (metadata['durationSeconds'] as num?)?.toInt();
    final date = parseMessageDate(startedAt);

    final Color statusColor;
    final String statusLabel;
    switch (status) {
      case 'completed':
        statusColor = Colors.green;
        statusLabel = 'Completed';
      case 'missed':
        statusColor = scheme.error;
        statusLabel = 'Missed';
      case 'rejected':
        statusColor = scheme.error;
        statusLabel = 'Rejected';
      case 'failed':
        statusColor = scheme.error;
        statusLabel = 'Failed';
      case 'cancelled':
        statusColor = scheme.onSurfaceVariant;
        statusLabel = 'Cancelled';
      default:
        statusColor = scheme.onSurfaceVariant;
        statusLabel = status;
    }

    final icon = isVideo ? Icons.videocam_rounded : Icons.call_rounded;
    final title = isVideo ? 'Video call' : 'Audio call';

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
              decoration: BoxDecoration(
                color: scheme.surfaceContainerHighest,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: scheme.outlineVariant),
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(icon, color: statusColor, size: 22),
                  const SizedBox(width: 10),
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(
                        title,
                        style: theme.textTheme.bodyMedium?.copyWith(
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      Text(
                        durationSeconds != null && status == 'completed'
                            ? '$statusLabel • ${_formatDuration(durationSeconds)}'
                            : statusLabel,
                        style: theme.textTheme.labelSmall?.copyWith(
                          color: statusColor,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
            const SizedBox(height: 2),
            Text(
              date == null
                  ? ''
                  : '${MaterialLocalizations.of(context).formatShortDate(date)} '
                      '${formatClockTime(context, startedAt)}',
              style: theme.textTheme.labelSmall?.copyWith(
                color: scheme.onSurfaceVariant,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
