import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/theme/app_semantic_colors.dart';
import '../../../core/widgets/widgets.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../../auth/application/auth_api.dart';
import '../../auth/application/auth_controller.dart';
import '../../exchange/application/exchange_controller.dart';
import '../../exchange/application/exchange_models.dart';
import '../../profile/widgets/profile_content.dart';
import '../application/group_controller.dart';
import '../application/group_models.dart';
import '../application/messaging_controller.dart';
import '../application/messaging_error_text.dart';

class CreateGroupSheet extends ConsumerStatefulWidget {
  const CreateGroupSheet({super.key});

  @override
  ConsumerState<CreateGroupSheet> createState() => _CreateGroupSheetState();
}

class _CreateGroupSheetState extends ConsumerState<CreateGroupSheet> {
  final TextEditingController _titleController = TextEditingController();
  MessagingLoadStatus _status = MessagingLoadStatus.loading;
  List<UserConnection> _connections = const [];
  Object? _error;
  Object? _actionError;
  final Set<String> _selected = {};
  bool _creating = false;

  @override
  void initState() {
    super.initState();
    Future<void>.microtask(_load);
  }

  @override
  void dispose() {
    _titleController.dispose();
    super.dispose();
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

  Future<void> _create() async {
    final l10n = AppLocalizations.of(context);
    final title = _titleController.text.trim();
    if (title.isEmpty) {
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(SnackBar(content: Text(l10n.groupTitleRequired)));
      return;
    }
    if (_selected.isEmpty) {
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(SnackBar(content: Text(l10n.groupSelectAtLeastOne)));
      return;
    }
    setState(() {
      _creating = true;
      _actionError = null;
    });
    try {
      final api = ref.read(groupsApiProvider);
      final group = await ref.read(authControllerProvider.notifier).withAccessToken(
            (token) => api.createGroup(
              token,
              title: title,
              memberIds: _selected.toList(),
            ),
          );
      if (!mounted) {
        return;
      }
      Navigator.of(context).pop<Group>(group);
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _creating = false;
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
          height: MediaQuery.sizeOf(context).height * 0.78,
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
                l10n.newGroupTitle,
                textAlign: TextAlign.center,
                style: theme.textTheme.titleMedium?.copyWith(
                  fontWeight: FontWeight.w800,
                ),
              ),
              const SizedBox(height: 12),
              if (_actionError != null) ...[
                AppMessageBanner(
                  message: _actionError is AuthApiException &&
                          (_actionError as AuthApiException).code == null
                      ? ((_selected.isEmpty)
                          ? l10n.groupSelectAtLeastOne
                          : l10n.groupTitleRequired)
                      : messagingErrorMessage(l10n, _actionError),
                ),
                const SizedBox(height: 8),
              ],
              AppTextField(
                controller: _titleController,
                label: l10n.groupTitleLabel,
                hintText: l10n.groupTitleHint,
              ),
              const SizedBox(height: 8),
              Text(
                l10n.groupSelectMembers,
                style: theme.textTheme.titleSmall?.copyWith(
                  fontWeight: FontWeight.w700,
                ),
              ),
              const SizedBox(height: 8),
              Expanded(child: _buildConnections(l10n)),
              const SizedBox(height: 8),
              FilledButton(
                onPressed: _creating ? null : _create,
                child: _creating
                    ? Row(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          const AppSpinner(size: 18),
                          const SizedBox(width: 8),
                          Text(l10n.groupCreating),
                        ],
                      )
                    : Text(l10n.groupCreateButton),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildConnections(AppLocalizations l10n) {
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
            final selected = _selected.contains(user.id);
            return AppCard(
              padding: const EdgeInsets.all(12),
              onTap: () {
                setState(() {
                  if (selected) {
                    _selected.remove(user.id);
                  } else {
                    _selected.add(user.id);
                  }
                });
              },
              child: Row(
                children: [
                  Checkbox(
                    value: selected,
                    onChanged: (_) {
                      setState(() {
                        if (selected) {
                          _selected.remove(user.id);
                        } else {
                          _selected.add(user.id);
                        }
                      });
                    },
                  ),
                  ProfileAvatar(
                    displayName: user.displayName,
                    avatarUrl: user.avatarUrl,
                    size: 40,
                  ),
                  const SizedBox(width: 10),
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
                        Text(
                          '@${user.username}',
                          style: Theme.of(context).textTheme.bodySmall?.copyWith(
                                color: Theme.of(context)
                                    .colorScheme
                                    .onSurfaceVariant,
                              ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            );
          },
        );
    }
  }
}