import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/theme/app_semantic_colors.dart';
import '../../../core/widgets/widgets.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../../auth/application/auth_controller.dart';
import '../../exchange/application/exchange_controller.dart';
import '../../exchange/application/exchange_models.dart';
import '../../profile/widgets/profile_content.dart';
import '../application/messaging_controller.dart';
import '../application/messaging_error_text.dart';
import '../application/messaging_models.dart';

/// Bottom sheet that starts a private conversation with an accepted
/// connection. Unconnected users never appear here, and the backend enforces
/// the same rule.
class NewChatSheet extends ConsumerStatefulWidget {
  const NewChatSheet({super.key});

  @override
  ConsumerState<NewChatSheet> createState() => _NewChatSheetState();
}

class _NewChatSheetState extends ConsumerState<NewChatSheet> {
  MessagingLoadStatus _status = MessagingLoadStatus.loading;
  List<UserConnection> _connections = const [];
  Object? _error;
  Object? _actionError;
  String? _openingUserId;

  @override
  void initState() {
    super.initState();
    Future<void>.microtask(_load);
  }

  Future<void> _load() async {
    if (mounted) {
      setState(() {
        _status = MessagingLoadStatus.loading;
        _error = null;
      });
    }
    try {
      final page = await ref.read(authControllerProvider.notifier).withAccessToken(
            (token) => ref
                .read(exchangeApiProvider)
                .getConnections(token, limit: 50),
          );
      if (!mounted) {
        return;
      }
      setState(() {
        _connections = page.items;
        _status = MessagingLoadStatus.success;
      });
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _error = error;
        _status = MessagingLoadStatus.error;
      });
    }
  }

  Future<void> _open(UserConnection connection) async {
    if (_openingUserId != null) {
      return;
    }
    setState(() {
      _openingUserId = connection.user.id;
      _actionError = null;
    });
    try {
      final api = ref.read(messagingApiProvider);
      final conversation =
          await ref.read(authControllerProvider.notifier).withAccessToken(
                (token) => api.openDirectConversation(token, connection.user.id),
              );
      if (!mounted) {
        return;
      }
      Navigator.of(context).pop<Conversation>(conversation);
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _openingUserId = null;
        _actionError = error;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final colors = context.appColors;

    return SafeArea(
      top: false,
      child: Padding(
        padding: EdgeInsets.only(
          left: 20,
          right: 20,
          top: 12,
          bottom: 12 + MediaQuery.viewInsetsOf(context).bottom,
        ),
        child: SizedBox(
          height: MediaQuery.sizeOf(context).height * 0.68,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Center(
                child: Container(
                  width: 40,
                  height: 4,
                  decoration: BoxDecoration(
                    color: colors.divider,
                    borderRadius: BorderRadius.circular(4),
                  ),
                ),
              ),
              const SizedBox(height: 14),
              Text(
                l10n.newMessageTitle,
                textAlign: TextAlign.center,
                style: theme.textTheme.titleMedium?.copyWith(
                  fontWeight: FontWeight.w800,
                ),
              ),
              const SizedBox(height: 12),
              if (_actionError != null) ...[
                AppMessageBanner(
                  message: messagingErrorMessage(l10n, _actionError),
                ),
                const SizedBox(height: 8),
              ],
              Expanded(child: _buildBody(l10n)),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildBody(AppLocalizations l10n) {
    switch (_status) {
      case MessagingLoadStatus.initial:
      case MessagingLoadStatus.loading:
        return AppLoadingState(message: l10n.messagesLoading);
      case MessagingLoadStatus.error:
        return AppEmptyState(
          icon: Icons.error_outline_rounded,
          title: l10n.newChatLoadFailed,
          message: messagingErrorMessage(l10n, _error),
          actionLabel: l10n.retryButton,
          onAction: _load,
          compact: true,
        );
      case MessagingLoadStatus.success:
        if (_connections.isEmpty) {
          return AppEmptyState(
            icon: Icons.group_outlined,
            title: l10n.newChatNoConnectionsTitle,
            message: l10n.newChatNoConnectionsMessage,
            compact: true,
          );
        }
        return ListView.separated(
          padding: const EdgeInsets.only(top: 4, bottom: 16),
          itemCount: _connections.length,
          separatorBuilder: (_, __) => const SizedBox(height: 10),
          itemBuilder: (context, index) {
            final connection = _connections[index];
            final user = connection.user;
            final isOpening = _openingUserId == user.id;
            return AppCard(
              padding: const EdgeInsets.all(12),
              onTap: _openingUserId == null ? () => _open(connection) : null,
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
                          style: Theme.of(context)
                              .textTheme
                              .titleSmall
                              ?.copyWith(fontWeight: FontWeight.w700),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          '@${user.username}',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: Theme.of(context).textTheme.bodySmall?.copyWith(
                                color: Theme.of(context)
                                    .colorScheme
                                    .onSurfaceVariant,
                              ),
                        ),
                      ],
                    ),
                  ),
                  if (isOpening) const AppSpinner(size: 20),
                ],
              ),
            );
          },
        );
    }
  }
}
