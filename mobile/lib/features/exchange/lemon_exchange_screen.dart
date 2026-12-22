import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme/app_semantic_colors.dart';
import '../../core/widgets/widgets.dart';
import '../../l10n/generated/app_localizations.dart';
import '../home/home_shell.dart';
import '../messaging/application/messaging_error_text.dart';
import '../messaging/application/open_chat.dart';
import '../profile/widgets/profile_content.dart';
import 'application/exchange_controller.dart';
import 'application/exchange_error_text.dart';
import 'application/exchange_models.dart';

/// Lemon Exchange screen (FR-17 to FR-21): incoming requests, outgoing
/// requests, and established connections. Accepting a request is the only way
/// a connection is created.
class LemonExchangeScreen extends ConsumerStatefulWidget {
  const LemonExchangeScreen({super.key});

  @override
  ConsumerState<LemonExchangeScreen> createState() =>
      _LemonExchangeScreenState();
}

class _LemonExchangeScreenState extends ConsumerState<LemonExchangeScreen>
    with SingleTickerProviderStateMixin {
  late final TabController _tabController;

  @override
  void initState() {
    super.initState();
    _tabController = TabController(length: 3, vsync: this);
    Future<void>.microtask(() {
      if (mounted) {
        ref.read(exchangeControllerProvider.notifier).load();
      }
    });
  }

  @override
  void dispose() {
    _tabController.dispose();
    super.dispose();
  }

  void _back() {
    if (context.canPop()) {
      context.pop();
    } else {
      context.go('/home');
    }
  }

  void _openDiscover() {
    ref.read(homeTabProvider.notifier).state = 1;
    if (context.canPop()) {
      context.pop();
    } else {
      context.go('/home');
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final colors = context.appColors;
    final state = ref.watch(exchangeControllerProvider);

    return AppScaffold(
      scrollable: false,
      appBar: AppBar(
        leading: AppIconButton(
          icon: Icons.arrow_back_rounded,
          tooltip: MaterialLocalizations.of(context).backButtonTooltip,
          onPressed: _back,
        ),
        title: Text(
          l10n.lemonExchangeTitle,
          style: theme.textTheme.titleMedium?.copyWith(
            fontWeight: FontWeight.w700,
          ),
        ),
        centerTitle: false,
        titleSpacing: 4,
      ),
      body: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          TabBar(
            controller: _tabController,
            labelColor: scheme.onSurface,
            unselectedLabelColor: scheme.onSurfaceVariant,
            indicatorColor: scheme.primary,
            dividerColor: colors.surfaceBorder,
            labelStyle: theme.textTheme.labelLarge?.copyWith(
              fontWeight: FontWeight.w700,
            ),
            tabs: [
              Tab(text: l10n.exchangeIncomingTab),
              Tab(text: l10n.exchangeOutgoingTab),
              Tab(text: l10n.exchangeConnectionsTab),
            ],
          ),
          const SizedBox(height: 8),
          Expanded(
            child: TabBarView(
              controller: _tabController,
              children: [
                _loadStateBody(
                  l10n: l10n,
                  state: state,
                  onSuccess: () => _ExchangeList(
                    items: state.incoming,
                    incoming: true,
                    emptyIcon: Icons.mark_email_unread_outlined,
                    emptyTitle: l10n.noIncomingExchanges,
                    emptyMessage: l10n.incomingEmptyHelp,
                  ),
                ),
                _loadStateBody(
                  l10n: l10n,
                  state: state,
                  onSuccess: () => _ExchangeList(
                    items: state.outgoing,
                    incoming: false,
                    emptyIcon: Icons.outbox_outlined,
                    emptyTitle: l10n.noOutgoingExchanges,
                    emptyMessage: l10n.outgoingEmptyHelp,
                    emptyActionLabel: l10n.findPeopleButton,
                    onEmptyAction: _openDiscover,
                  ),
                ),
                _loadStateBody(
                  l10n: l10n,
                  state: state,
                  onSuccess: () => _ConnectionList(
                    connections: state.connections,
                    onFindPeople: _openDiscover,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _loadStateBody({
    required AppLocalizations l10n,
    required ExchangeState state,
    required Widget Function() onSuccess,
  }) {
    switch (state.status) {
      case ExchangeLoadStatus.initial:
      case ExchangeLoadStatus.loading:
        return AppLoadingState(message: l10n.exchangeLoading);
      case ExchangeLoadStatus.error:
        return AppEmptyState(
          icon: Icons.cloud_off_rounded,
          title: l10n.exchangeLoadFailed,
          message: exchangeErrorMessage(l10n, state.error),
          actionLabel: l10n.retryButton,
          onAction: () => ref.read(exchangeControllerProvider.notifier).load(),
        );
      case ExchangeLoadStatus.success:
        return onSuccess();
    }
  }
}

/// Shows the result of an exchange action as a snackbar.
Future<void> _showActionResult(
  BuildContext context,
  AppLocalizations l10n,
  Object? error,
  String successMessage,
) async {
  if (!context.mounted) {
    return;
  }
  final message =
      error == null ? successMessage : exchangeErrorMessage(l10n, error);
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(message)));
}

class _ExchangeList extends StatelessWidget {
  const _ExchangeList({
    required this.items,
    required this.incoming,
    required this.emptyIcon,
    required this.emptyTitle,
    required this.emptyMessage,
    this.emptyActionLabel,
    this.onEmptyAction,
  });

  final List<LemonExchange> items;
  final bool incoming;
  final IconData emptyIcon;
  final String emptyTitle;
  final String emptyMessage;
  final String? emptyActionLabel;
  final VoidCallback? onEmptyAction;

  @override
  Widget build(BuildContext context) {
    if (items.isEmpty) {
      return AppEmptyState(
        icon: emptyIcon,
        title: emptyTitle,
        message: emptyMessage,
        actionLabel: emptyActionLabel,
        onAction: onEmptyAction,
      );
    }
    return ListView.separated(
      padding: const EdgeInsets.fromLTRB(0, 4, 0, 24),
      itemCount: items.length,
      separatorBuilder: (_, __) => const SizedBox(height: 10),
      itemBuilder: (context, index) => _ExchangeCard(
        exchange: items[index],
        incoming: incoming,
      ),
    );
  }
}

class _ExchangeCard extends ConsumerWidget {
  const _ExchangeCard({required this.exchange, required this.incoming});

  final LemonExchange exchange;
  final bool incoming;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final state = ref.watch(exchangeControllerProvider);
    final notifier = ref.read(exchangeControllerProvider.notifier);
    final user = exchange.counterpart;

    final acceptBusy = state.isBusy('accept:${exchange.id}');
    final declineBusy = state.isBusy('decline:${exchange.id}');
    final cancelBusy = state.isBusy('cancel:${exchange.id}');
    final actionBusy = acceptBusy || declineBusy || cancelBusy;

    final created = DateTime.tryParse(exchange.createdAt)?.toLocal();
    final dateLabel = created == null
        ? ''
        : MaterialLocalizations.of(context).formatMediumDate(created);

    return AppCard(
      padding: const EdgeInsets.all(14),
      onTap: () => context.push('/profile/${user.username}'),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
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
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: scheme.onSurfaceVariant,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              _StatusChip(status: exchange.status),
            ],
          ),
          if (exchange.message != null &&
              exchange.message!.trim().isNotEmpty) ...[
            const SizedBox(height: 10),
            Text(
              exchange.message!.trim(),
              style: theme.textTheme.bodyMedium?.copyWith(height: 1.35),
            ),
          ],
          if (dateLabel.isNotEmpty) ...[
            const SizedBox(height: 6),
            Text(
              dateLabel,
              style: theme.textTheme.bodySmall?.copyWith(
                color: scheme.onSurfaceVariant,
              ),
            ),
          ],
          if (exchange.isPending) ...[
            const SizedBox(height: 12),
            if (incoming)
              Row(
                children: [
                  Expanded(
                    child: AppButton(
                      label: l10n.acceptButton,
                      isLoading: acceptBusy,
                      onPressed: actionBusy
                          ? null
                          : () async {
                              final outcome = await notifier.accept(
                                exchange.id,
                              );
                              if (!context.mounted) {
                                return;
                              }
                              if (!outcome.succeeded) {
                                await _showActionResult(
                                  context,
                                  l10n,
                                  outcome.error,
                                  l10n.exchangeAcceptedSuccess,
                                );
                                return;
                              }
                              final conversationId =
                                  outcome.exchange?.conversationId;
                              ScaffoldMessenger.of(context)
                                ..hideCurrentSnackBar()
                                ..showSnackBar(
                                  SnackBar(
                                    content: Text(l10n.exchangeAcceptedSuccess),
                                  ),
                                );
                              // Open the private conversation immediately.
                              if (conversationId != null &&
                                  conversationId.isNotEmpty) {
                                await context.push('/chats/$conversationId');
                              }
                            },
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: AppButton(
                      label: l10n.declineButton,
                      variant: AppButtonVariant.secondary,
                      isLoading: declineBusy,
                      onPressed: actionBusy
                          ? null
                          : () async {
                              final error = await notifier.decline(
                                exchange.id,
                              );
                              if (context.mounted) {
                                await _showActionResult(
                                  context,
                                  l10n,
                                  error,
                                  l10n.exchangeDeclinedSuccess,
                                );
                              }
                            },
                    ),
                  ),
                ],
              )
            else
              AppButton(
                label: l10n.cancelRequestButton,
                variant: AppButtonVariant.secondary,
                isLoading: cancelBusy,
                onPressed: actionBusy
                    ? null
                    : () async {
                        final error = await notifier.cancel(exchange.id);
                        if (context.mounted) {
                          await _showActionResult(
                            context,
                            l10n,
                            error,
                            l10n.exchangeCancelledSuccess,
                          );
                        }
                      },
              ),
          ],
        ],
      ),
    );
  }
}

class _StatusChip extends StatelessWidget {
  const _StatusChip({required this.status});

  final ExchangeStatus status;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final scheme = Theme.of(context).colorScheme;
    final colors = context.appColors;
    final label = exchangeStatusLabel(l10n, status);

    return switch (status) {
      ExchangeStatus.accepted => AppStatusPill(
          label: label,
          icon: Icons.check_circle_outline_rounded,
          backgroundColor: scheme.primary,
          foregroundColor: scheme.onPrimary,
        ),
      ExchangeStatus.pending => AppStatusPill(
          label: label,
          icon: Icons.hourglass_empty_rounded,
        ),
      ExchangeStatus.declined || ExchangeStatus.cancelled => AppStatusPill(
          label: label,
          backgroundColor: colors.inputFill,
          foregroundColor: scheme.onSurfaceVariant,
        ),
    };
  }
}

class _ConnectionList extends ConsumerStatefulWidget {
  const _ConnectionList({
    required this.connections,
    required this.onFindPeople,
  });

  final List<UserConnection> connections;
  final VoidCallback onFindPeople;

  @override
  ConsumerState<_ConnectionList> createState() => _ConnectionListState();
}

class _ConnectionListState extends ConsumerState<_ConnectionList> {
  final Set<String> _openingChatIds = {};

  Future<void> _openChat(
    AppLocalizations l10n,
    UserConnection connection,
  ) async {
    final userId = connection.user.id;
    if (_openingChatIds.contains(userId)) {
      return;
    }
    setState(() => _openingChatIds.add(userId));
    try {
      final conversation = await openDirectChatWith(ref, userId);
      if (!mounted) {
        return;
      }
      setState(() => _openingChatIds.remove(userId));
      await context.push('/chats/${conversation.id}');
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() => _openingChatIds.remove(userId));
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(
          SnackBar(content: Text(messagingErrorMessage(l10n, error))),
        );
    }
  }

  Future<void> _confirmRemove(
    BuildContext context,
    AppLocalizations l10n,
    UserConnection connection,
  ) async {
    final notifier = ref.read(exchangeControllerProvider.notifier);
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(l10n.removeConnectionTitle),
        content: Text(
          l10n.removeConnectionBody(connection.user.displayName),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(false),
            child: Text(l10n.cancelDialogButton),
          ),
          FilledButton(
            onPressed: () => Navigator.of(dialogContext).pop(true),
            child: Text(l10n.removeConnectionConfirm),
          ),
        ],
      ),
    );
    if (confirmed != true || !context.mounted) {
      return;
    }
    final error = await notifier.removeConnection(connection.user.id);
    if (context.mounted) {
      await _showActionResult(
        context,
        l10n,
        error,
        l10n.connectionRemovedSuccess,
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final state = ref.watch(exchangeControllerProvider);
    final connections = widget.connections;
    final onFindPeople = widget.onFindPeople;

    if (connections.isEmpty) {
      return AppEmptyState(
        icon: Icons.group_outlined,
        title: l10n.noConnections,
        message: l10n.noConnectionsHelp,
        actionLabel: l10n.findPeopleButton,
        onAction: onFindPeople,
      );
    }

    return ListView.separated(
      padding: const EdgeInsets.fromLTRB(0, 4, 0, 24),
      itemCount: connections.length,
      separatorBuilder: (_, __) => const SizedBox(height: 10),
      itemBuilder: (context, index) {
        final connection = connections[index];
        final user = connection.user;
        final isBusy = state.isBusy('connection:${user.id}');
        final isOpeningChat = _openingChatIds.contains(user.id);
        return AppCard(
          padding: const EdgeInsets.all(14),
          onTap: () => context.push('/profile/${user.username}'),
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
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: scheme.onSurfaceVariant,
                      ),
                    ),
                  ],
                ),
              ),
              if (isOpeningChat)
                const Padding(
                  padding: EdgeInsets.all(12),
                  child: AppSpinner(size: 20),
                )
              else
                AppIconButton(
                  icon: Icons.chat_bubble_outline_rounded,
                  tooltip: l10n.openChatTooltip,
                  onPressed: () => _openChat(l10n, connection),
                ),
              const SizedBox(width: 2),
              if (isBusy)
                const Padding(
                  padding: EdgeInsets.all(12),
                  child: AppSpinner(size: 20),
                )
              else
                AppIconButton(
                  icon: Icons.person_remove_outlined,
                  tooltip: l10n.removeConnectionButton,
                  onPressed: () => _confirmRemove(context, l10n, connection),
                ),
            ],
          ),
        );
      },
    );
  }
}
