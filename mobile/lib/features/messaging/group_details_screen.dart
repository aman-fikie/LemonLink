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
import 'widgets/add_group_members_sheet.dart';

class GroupDetailsScreen extends ConsumerStatefulWidget {
  const GroupDetailsScreen({super.key, required this.groupId});

  final String groupId;

  @override
  ConsumerState<GroupDetailsScreen> createState() => _GroupDetailsScreenState();
}

class _GroupDetailsScreenState extends ConsumerState<GroupDetailsScreen> {
  Group? _group;
  Object? _error;
  bool _loading = true;
  bool _working = false;

  @override
  void initState() {
    super.initState();
    Future<void>.microtask(_load);
  }

  Future<void> _load() async {
    if (mounted) {
      setState(() {
        _loading = true;
        _error = null;
      });
    }
    try {
      final group = await ref.read(authControllerProvider.notifier).withAccessToken(
            (token) => ref.read(groupsApiProvider).getGroup(token, widget.groupId),
          );
      if (!mounted) {
        return;
      }
      setState(() {
        _group = group;
        _loading = false;
      });
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _error = error;
        _loading = false;
      });
    }
  }

  Future<void> _leave() async {
    final l10n = AppLocalizations.of(context);
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(l10n.groupLeaveTitle),
        content: Text(l10n.groupLeaveConfirm),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(false),
            child: Text(l10n.cancelDialogButton),
          ),
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(true),
            child: Text(l10n.groupLeaveButton),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) {
      return;
    }
    setState(() => _working = true);
    try {
      final currentUserId = ref.read(authControllerProvider).user?.id ?? '';
      await ref.read(authControllerProvider.notifier).withAccessToken(
            (token) => ref
                .read(groupsApiProvider)
                .removeMember(token, widget.groupId, currentUserId),
          );
      if (!mounted) {
        return;
      }
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(l10n.groupLeaveSuccess)),
      );
      context.pop();
    } catch (error) {
      if (!mounted) {
        return;
      }
      _showError(error);
    } finally {
      if (mounted) {
        setState(() => _working = false);
      }
    }
  }

  Future<void> _removeMember(GroupMember member) async {
    final l10n = AppLocalizations.of(context);
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(l10n.groupRemoveMemberTitle),
        content: Text(l10n.groupRemoveMemberConfirm),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(false),
            child: Text(l10n.cancelDialogButton),
          ),
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(true),
            child: Text(l10n.groupRemoveButton),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) {
      return;
    }
    setState(() => _working = true);
    try {
      await ref.read(authControllerProvider.notifier).withAccessToken(
            (token) => ref
                .read(groupsApiProvider)
                .removeMember(token, widget.groupId, member.id),
          );
      if (!mounted) {
        return;
      }
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(l10n.groupMemberRemovedSuccess)),
      );
      await _load();
    } catch (error) {
      if (!mounted) {
        return;
      }
      _showError(error);
    } finally {
      if (mounted) {
        setState(() => _working = false);
      }
    }
  }

  Future<void> _updateRole(GroupMember member, String role) async {
    setState(() => _working = true);
    try {
      await ref.read(authControllerProvider.notifier).withAccessToken(
            (token) => ref
                .read(groupsApiProvider)
                .updateMemberRole(token, widget.groupId, member.id, role),
          );
      if (!mounted) {
        return;
      }
      final l10n = AppLocalizations.of(context);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(l10n.groupRoleUpdatedSuccess)),
      );
      await _load();
    } catch (error) {
      if (!mounted) {
        return;
      }
      _showError(error);
    } finally {
      if (mounted) {
        setState(() => _working = false);
      }
    }
  }

  Future<void> _addMembers() async {
    final group = await showModalBottomSheet<Group>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Theme.of(context).colorScheme.surface,
      builder: (_) => AddGroupMembersSheet(groupId: widget.groupId),
    );
    if (!mounted || group == null) {
      return;
    }
    final l10n = AppLocalizations.of(context);
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(l10n.groupMembersAddedSuccess)),
    );
    setState(() => _group = group);
  }

  void _showError(Object error) {
    final l10n = AppLocalizations.of(context);
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(
        SnackBar(content: Text(messagingErrorMessage(l10n, error))),
      );
  }

  String _roleLabel(AppLocalizations l10n, String role) {
    switch (role) {
      case 'owner':
        return l10n.groupRoleOwner;
      case 'admin':
        return l10n.groupRoleAdmin;
      default:
        return l10n.groupRoleMember;
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final group = _group;

    return AppScaffold(
      scrollable: true,
      appBar: AppBar(title: Text(l10n.groupDetailsTitle)),
      body: _loading
          ? AppLoadingState(message: l10n.groupsLoading)
          : _error != null
              ? AppEmptyState(
                  icon: Icons.error_outline_rounded,
                  title: l10n.groupDetailsLoadFailed,
                  message: messagingErrorMessage(l10n, _error),
                  actionLabel: l10n.retryButton,
                  onAction: _load,
                )
              : group == null
                  ? const SizedBox.shrink()
                  : Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Center(
                          child: ProfileAvatar(
                            displayName: group.title,
                            avatarUrl: group.avatarUrl,
                            size: 72,
                          ),
                        ),
                        const SizedBox(height: 12),
                        Text(
                          group.title,
                          textAlign: TextAlign.center,
                          style: theme.textTheme.titleLarge?.copyWith(
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                        const SizedBox(height: 4),
                        Text(
                          l10n.memberCount(group.memberCount),
                          textAlign: TextAlign.center,
                          style: theme.textTheme.bodySmall?.copyWith(
                            color: scheme.onSurfaceVariant,
                          ),
                        ),
                        const SizedBox(height: 16),
                        if (group.canManageMembers) ...[
                          OutlinedButton.icon(
                            onPressed: _working ? null : _addMembers,
                            icon: const Icon(Icons.person_add_alt_1_rounded),
                            label: Text(l10n.groupAddMembersButton),
                          ),
                          const SizedBox(height: 8),
                        ],
                        if (group.isOwner == false) ...[
                          OutlinedButton.icon(
                            onPressed: _working ? null : _leave,
                            icon: const Icon(Icons.exit_to_app_rounded),
                            label: Text(l10n.groupLeaveButton),
                          ),
                          const SizedBox(height: 8),
                        ],
                        if (group.isOwner) ...[
                          Padding(
                            padding: const EdgeInsets.only(bottom: 8),
                            child: Text(
                              l10n.groupOwnerCannotLeave,
                              textAlign: TextAlign.center,
                              style: theme.textTheme.bodySmall?.copyWith(
                                color: scheme.onSurfaceVariant,
                              ),
                            ),
                          ),
                        ],
                        Text(
                          l10n.groupMembersTitle,
                          style: theme.textTheme.titleMedium?.copyWith(
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                        const SizedBox(height: 8),
                        ...group.members?.map((member) {
                              final canManage =
                                  group.canManageMembers && !member.isOwner;
                              return Card(
                                margin: const EdgeInsets.only(bottom: 8),
                                child: ListTile(
                                  leading: ProfileAvatar(
                                    displayName: member.displayName,
                                    avatarUrl: member.avatarUrl,
                                    size: 40,
                                  ),
                                  title: Text(member.displayName),
                                  subtitle: Text(
                                    '@${member.username} · ${_roleLabel(l10n, member.role)}',
                                  ),
                                  trailing: canManage
                                      ? PopupMenuButton<String>(
                                          onSelected: (value) {
                                            if (value == 'remove') {
                                              _removeMember(member);
                                            } else if (value == 'admin') {
                                              _updateRole(member, 'admin');
                                            } else if (value == 'member') {
                                              _updateRole(member, 'member');
                                            }
                                          },
                                          itemBuilder: (_) => [
                                            if (member.role != 'admin')
                                              PopupMenuItem(
                                                value: 'admin',
                                                child: Text(l10n.groupMakeAdmin),
                                              )
                                            else
                                              PopupMenuItem(
                                                value: 'member',
                                                child: Text(l10n.groupMakeMember),
                                              ),
                                            PopupMenuItem(
                                              value: 'remove',
                                              child: Text(l10n.groupRemoveMember),
                                            ),
                                          ],
                                        )
                                      : null,
                                ),
                              );
                            }) ??
                            const [],
                      ],
                    ),
    );
  }
}