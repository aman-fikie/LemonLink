import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme/app_semantic_colors.dart';
import '../../core/widgets/widgets.dart';
import '../../l10n/generated/app_localizations.dart';
import 'application/notifications_controller.dart';
import 'application/notifications_models.dart';
import 'application/notifications_text.dart';

class NotificationsScreen extends ConsumerStatefulWidget {
  const NotificationsScreen({super.key});

  @override
  ConsumerState<NotificationsScreen> createState() =>
      _NotificationsScreenState();
}

class _NotificationsScreenState extends ConsumerState<NotificationsScreen> {
  @override
  void initState() {
    super.initState();
    Future<void>.microtask(() {
      if (!mounted) return;
      final controller = ref.read(notificationsControllerProvider.notifier);
      controller.connectRealtime();
      controller.load();
    });
  }

  Future<void> _markAllRead() async {
    final l10n = AppLocalizations.of(context);
    try {
      await ref.read(notificationsControllerProvider.notifier).markAllRead();
    } catch (error) {
      if (mounted) {
        _showError(notificationErrorMessage(l10n, error));
      }
    }
  }

  Future<void> _open(AppNotification notification) async {
    final l10n = AppLocalizations.of(context);
    if (!notification.isRead) {
      try {
        await ref
            .read(notificationsControllerProvider.notifier)
            .markRead(notification.id);
      } catch (error) {
        if (mounted) {
          _showError(notificationErrorMessage(l10n, error));
        }
      }
    }
    if (!mounted) return;
    final route = notificationRoute(notification);
    if (route == null) return;
    if (route == '/home') {
      context.go(route);
    } else {
      context.push(route);
    }
  }

  void _showError(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(message)),
    );
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final state = ref.watch(notificationsControllerProvider);

    return AppScaffold(
      scrollable: false,
      appBar: AppBar(
        title: Text(l10n.notificationsTitle),
        actions: [
          if (state.unreadCount > 0)
            TextButton(
              onPressed: state.markingAll ? null : _markAllRead,
              child: Text(l10n.notificationsMarkAllRead),
            ),
        ],
      ),
      body: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (state.items.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 4, bottom: 10),
              child: Text(
                l10n.notificationsUnreadLabel(state.unreadCount),
                style: Theme.of(context).textTheme.labelLarge?.copyWith(
                      color: context.appColors.link,
                      fontWeight: FontWeight.w700,
                    ),
              ),
            ),
          Expanded(child: _buildBody(l10n, state)),
        ],
      ),
    );
  }

  Widget _buildBody(AppLocalizations l10n, NotificationsState state) {
    switch (state.status) {
      case NotificationsStatus.initial:
      case NotificationsStatus.loading:
        return AppLoadingState(message: l10n.notificationsLoading);
      case NotificationsStatus.error:
        return AppEmptyState(
          icon: Icons.error_outline_rounded,
          title: l10n.notificationsLoadFailed,
          message: notificationErrorMessage(l10n, state.error),
          actionLabel: l10n.retryButton,
          onAction: () =>
              ref.read(notificationsControllerProvider.notifier).load(),
        );
      case NotificationsStatus.success:
        if (state.items.isEmpty) {
          return AppEmptyState(
            icon: Icons.notifications_none_rounded,
            title: l10n.notificationsEmptyTitle,
            message: l10n.notificationsEmptyMessage,
            actionLabel: l10n.retryButton,
            onAction: () =>
                ref.read(notificationsControllerProvider.notifier).refresh(),
          );
        }
        return RefreshIndicator(
          onRefresh: () =>
              ref.read(notificationsControllerProvider.notifier).refresh(),
          child: ListView.separated(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.only(bottom: 24),
            itemCount: state.items.length + (state.nextCursor != null ? 1 : 0),
            separatorBuilder: (_, __) => const SizedBox(height: 10),
            itemBuilder: (context, index) {
              if (index >= state.items.length) {
                return Center(
                  child: Padding(
                    padding: const EdgeInsets.only(top: 8),
                    child: AppButton(
                      label: l10n.notificationsLoadMore,
                      variant: AppButtonVariant.secondary,
                      isExpanded: false,
                      isLoading: state.loadingMore,
                      onPressed: state.loadingMore
                          ? null
                          : () => ref
                              .read(notificationsControllerProvider.notifier)
                              .loadMore(),
                    ),
                  ),
                );
              }
              final notification = state.items[index];
              return _NotificationTile(
                notification: notification,
                busy: state.busyIds.contains(notification.id),
                onTap: () => _open(notification),
              );
            },
          ),
        );
    }
  }
}

class _NotificationTile extends StatelessWidget {
  const _NotificationTile({
    required this.notification,
    required this.busy,
    required this.onTap,
  });

  final AppNotification notification;
  final bool busy;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final colors = context.appColors;
    final l10n = AppLocalizations.of(context);
    final unread = !notification.isRead;
    final message = notificationMessage(l10n, notification);
    final timeLabel = notificationTimeLabel(context, notification.createdAt);

    return AppCard(
      onTap: busy ? null : onTap,
      padding: const EdgeInsets.all(14),
      borderColor: unread ? scheme.primary : colors.surfaceBorder,
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            width: 42,
            height: 42,
            decoration: BoxDecoration(
              color: colors.illustrationBackground,
              shape: BoxShape.circle,
              border: Border.all(color: colors.surfaceBorder),
            ),
            child: Icon(
              notificationIcon(notification.type),
              color: unread ? scheme.primary : colors.link,
              size: 21,
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  message,
                  style: theme.textTheme.bodyMedium?.copyWith(
                    fontWeight: unread ? FontWeight.w700 : FontWeight.w500,
                    color: scheme.onSurface,
                  ),
                ),
                if (timeLabel.isNotEmpty) ...[
                  const SizedBox(height: 4),
                  Text(
                    timeLabel,
                    style: theme.textTheme.labelSmall?.copyWith(
                      color: scheme.onSurfaceVariant,
                    ),
                  ),
                ],
              ],
            ),
          ),
          if (unread) ...[
            const SizedBox(width: 8),
            Semantics(
              label: l10n.notificationsUnreadSemantic,
              child: Container(
                width: 10,
                height: 10,
                margin: const EdgeInsets.only(top: 5),
                decoration: BoxDecoration(
                  color: scheme.primary,
                  shape: BoxShape.circle,
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }
}
