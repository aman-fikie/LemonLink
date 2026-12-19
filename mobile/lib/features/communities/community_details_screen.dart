import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/widgets/widgets.dart';
import '../../l10n/generated/app_localizations.dart';
import '../auth/application/auth_controller.dart';
import '../moderation/application/moderation_models.dart';
import '../moderation/moderation_actions.dart';
import '../profile/widgets/profile_content.dart';
import 'application/community_controller.dart';
import 'application/community_error_text.dart';
import 'application/community_models.dart';

enum _CommunityMenuAction { report, block }

class CommunityDetailsScreen extends ConsumerStatefulWidget {
  const CommunityDetailsScreen({super.key, required this.communityId});

  final String communityId;

  @override
  ConsumerState<CommunityDetailsScreen> createState() =>
      _CommunityDetailsScreenState();
}

class _CommunityDetailsScreenState
    extends ConsumerState<CommunityDetailsScreen> {
  Community? _community;
  List<CommunityJoinRequest> _requests = const [];
  Object? _error;
  bool _loading = true;
  bool _loadingRequests = false;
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
      final community =
          await ref.read(authControllerProvider.notifier).withAccessToken(
                (token) => ref
                    .read(communitiesApiProvider)
                    .getCommunity(token, widget.communityId),
              );
      if (!mounted) {
        return;
      }
      setState(() {
        _community = community;
        _loading = false;
      });
      if (community.canManage) {
        await _loadRequests();
      } else if (mounted) {
        setState(() => _requests = const []);
      }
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

  Future<void> _loadRequests() async {
    if (mounted) {
      setState(() => _loadingRequests = true);
    }
    try {
      final requests =
          await ref.read(authControllerProvider.notifier).withAccessToken(
                (token) => ref
                    .read(communitiesApiProvider)
                    .getJoinRequests(token, widget.communityId),
              );
      if (!mounted) {
        return;
      }
      setState(() => _requests = requests);
    } catch (_) {
      if (mounted) {
        setState(() => _requests = const []);
      }
    } finally {
      if (mounted) {
        setState(() => _loadingRequests = false);
      }
    }
  }

  Future<void> _requestToJoin() async {
    setState(() => _working = true);
    try {
      await ref.read(authControllerProvider.notifier).withAccessToken(
            (token) => ref
                .read(communitiesApiProvider)
                .requestToJoin(token, widget.communityId),
          );
      if (!mounted) {
        return;
      }
      final l10n = AppLocalizations.of(context);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(l10n.communityJoinRequestedSuccess)),
      );
      await _load();
    } catch (error) {
      if (mounted) {
        _showError(communityErrorMessage(AppLocalizations.of(context), error));
      }
    } finally {
      if (mounted) {
        setState(() => _working = false);
      }
    }
  }

  Future<void> _leave() async {
    final l10n = AppLocalizations.of(context);
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(l10n.communityLeaveTitle),
        content: Text(l10n.communityLeaveConfirm),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(false),
            child: Text(l10n.cancelDialogButton),
          ),
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(true),
            child: Text(l10n.communityLeaveButton),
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
                .read(communitiesApiProvider)
                .removeMember(token, widget.communityId, currentUserId),
          );
      if (!mounted) {
        return;
      }
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(l10n.communityLeaveSuccess)),
      );
      context.pop();
    } catch (error) {
      if (mounted) {
        _showError(communityErrorMessage(AppLocalizations.of(context), error));
      }
    } finally {
      if (mounted) {
        setState(() => _working = false);
      }
    }
  }

  Future<void> _removeMember(CommunityMember member) async {
    final l10n = AppLocalizations.of(context);
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(l10n.communityRemoveMemberTitle),
        content: Text(l10n.communityRemoveMemberConfirm),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(false),
            child: Text(l10n.cancelDialogButton),
          ),
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(true),
            child: Text(l10n.communityRemoveButton),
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
                .read(communitiesApiProvider)
                .removeMember(token, widget.communityId, member.id),
          );
      if (!mounted) {
        return;
      }
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(l10n.communityMemberRemovedSuccess)),
      );
      await _load();
    } catch (error) {
      if (mounted) {
        _showError(communityErrorMessage(AppLocalizations.of(context), error));
      }
    } finally {
      if (mounted) {
        setState(() => _working = false);
      }
    }
  }

  Future<void> _updateRole(CommunityMember member, String role) async {
    setState(() => _working = true);
    try {
      await ref.read(authControllerProvider.notifier).withAccessToken(
            (token) => ref
                .read(communitiesApiProvider)
                .updateMemberRole(token, widget.communityId, member.id, role),
          );
      if (!mounted) {
        return;
      }
      final l10n = AppLocalizations.of(context);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(l10n.communityRoleUpdatedSuccess)),
      );
      await _load();
    } catch (error) {
      if (mounted) {
        _showError(communityErrorMessage(AppLocalizations.of(context), error));
      }
    } finally {
      if (mounted) {
        setState(() => _working = false);
      }
    }
  }

  Future<void> _reviewRequest(
    CommunityJoinRequest request,
    bool approve,
  ) async {
    setState(() => _working = true);
    try {
      await ref.read(authControllerProvider.notifier).withAccessToken(
            (token) => approve
                ? ref
                    .read(communitiesApiProvider)
                    .approveRequest(token, request.id)
                : ref
                    .read(communitiesApiProvider)
                    .rejectRequest(token, request.id),
          );
      if (!mounted) {
        return;
      }
      final l10n = AppLocalizations.of(context);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            approve
                ? l10n.communityRequestApprovedSuccess
                : l10n.communityRequestRejectedSuccess,
          ),
        ),
      );
      await _load();
    } catch (error) {
      if (mounted) {
        _showError(communityErrorMessage(AppLocalizations.of(context), error));
      }
    } finally {
      if (mounted) {
        setState(() => _working = false);
      }
    }
  }

  void _showError(String message) {
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(message)));
  }

  String _roleLabel(AppLocalizations l10n, String role) {
    switch (role) {
      case 'owner':
        return l10n.communityRoleOwner;
      case 'admin':
        return l10n.communityRoleAdmin;
      default:
        return l10n.communityRoleMember;
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final community = _community;
    final currentUserId = ref.watch(authControllerProvider).user?.id ?? '';

    return AppScaffold(
      appBar: AppBar(
        title: Text(l10n.communityDetailsTitle),
        actions: [
          if (community != null)
            PopupMenuButton<_CommunityMenuAction>(
              tooltip: l10n.moderationReportTitle,
              onSelected: (value) async {
                if (value == _CommunityMenuAction.report) {
                  openReportScreen(
                    context,
                    targetType: ReportTargetType.community,
                    targetId: community.id,
                  );
                } else if (value == _CommunityMenuAction.block) {
                  CommunityMember? owner;
                  for (final member in community.members ?? const []) {
                    if (member.id == community.ownerId) {
                      owner = member;
                      break;
                    }
                  }
                  final blocked = await confirmBlockUser(
                    context,
                    ref,
                    userId: community.ownerId,
                    displayName: owner?.displayName ?? community.name,
                  );
                  if (blocked && context.mounted) {
                    if (context.canPop()) {
                      context.pop();
                    } else {
                      context.go('/home');
                    }
                  }
                }
              },
              itemBuilder: (_) => [
                PopupMenuItem(
                  value: _CommunityMenuAction.report,
                  child: Text(l10n.moderationReportCommunityAction),
                ),
                if (community.ownerId.isNotEmpty &&
                    community.ownerId != currentUserId)
                  PopupMenuItem(
                    value: _CommunityMenuAction.block,
                    child: Text(l10n.moderationBlockOwnerAction),
                  ),
              ],
            ),
        ],
      ),
      body: _loading
          ? AppLoadingState(message: l10n.communitiesLoading)
          : _error != null
              ? AppEmptyState(
                  icon: Icons.error_outline_rounded,
                  title: l10n.communityDetailsLoadFailed,
                  message: communityErrorMessage(l10n, _error),
                  actionLabel: l10n.retryButton,
                  onAction: _load,
                )
              : community == null
                  ? const SizedBox.shrink()
                  : Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Center(
                          child: ProfileAvatar(
                            displayName: community.name,
                            avatarUrl: community.avatarUrl,
                            size: 72,
                          ),
                        ),
                        const SizedBox(height: 12),
                        Text(
                          community.name,
                          textAlign: TextAlign.center,
                          style: theme.textTheme.titleLarge?.copyWith(
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                        const SizedBox(height: 4),
                        Text(
                          '${community.category} · ${l10n.memberCount(community.memberCount)}',
                          textAlign: TextAlign.center,
                          style: theme.textTheme.bodySmall?.copyWith(
                            color: scheme.onSurfaceVariant,
                          ),
                        ),
                        if (community.myRole != null) ...[
                          const SizedBox(height: 6),
                          Text(
                            _roleLabel(l10n, community.myRole!),
                            textAlign: TextAlign.center,
                            style: theme.textTheme.labelMedium?.copyWith(
                              color: scheme.primary,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                        ],
                        const SizedBox(height: 16),
                        Text(
                          community.description,
                          style: theme.textTheme.bodyMedium,
                        ),
                        const SizedBox(height: 16),
                        if (!community.isMember) ...[
                          if (community.hasPendingRequest) ...[
                            AppMessageBanner(
                              type: AppMessageBannerType.info,
                              message: l10n.communityJoinPending,
                            ),
                            const SizedBox(height: 12),
                          ] else if (community.wasRejected) ...[
                            AppMessageBanner(
                              type: AppMessageBannerType.info,
                              message: l10n.communityJoinRejected,
                            ),
                            const SizedBox(height: 12),
                          ],
                          AppButton(
                            label: l10n.communityJoinButton,
                            isLoading: _working,
                            onPressed: _working || community.hasPendingRequest
                                ? null
                                : _requestToJoin,
                          ),
                          const SizedBox(height: 16),
                          AppCard(
                            child: Row(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Icon(
                                  Icons.lock_outline_rounded,
                                  color: scheme.onSurfaceVariant,
                                ),
                                const SizedBox(width: 12),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        l10n.communityMemberOnlyTitle,
                                        style: theme.textTheme.titleSmall
                                            ?.copyWith(
                                          fontWeight: FontWeight.w700,
                                        ),
                                      ),
                                      const SizedBox(height: 4),
                                      Text(
                                        l10n.communityMemberOnlyLocked,
                                        style:
                                            theme.textTheme.bodySmall?.copyWith(
                                          color: scheme.onSurfaceVariant,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ] else ...[
                          if (community.canManage) ...[
                            Text(
                              l10n.communityJoinRequestsTitle,
                              style: theme.textTheme.titleMedium?.copyWith(
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                            const SizedBox(height: 8),
                            if (_loadingRequests)
                              const Padding(
                                padding: EdgeInsets.symmetric(vertical: 8),
                                child: AppLinearLoader(),
                              )
                            else if (_requests.isEmpty)
                              Padding(
                                padding: const EdgeInsets.only(bottom: 8),
                                child: Text(
                                  l10n.communityNoJoinRequests,
                                  style: theme.textTheme.bodySmall?.copyWith(
                                    color: scheme.onSurfaceVariant,
                                  ),
                                ),
                              )
                            else
                              ..._requests.map(
                                (request) => Card(
                                  margin: const EdgeInsets.only(bottom: 8),
                                  child: Padding(
                                    padding: const EdgeInsets.all(12),
                                    child: Row(
                                      children: [
                                        ProfileAvatar(
                                          displayName: request.user.displayName,
                                          avatarUrl: request.user.avatarUrl,
                                          size: 40,
                                        ),
                                        const SizedBox(width: 12),
                                        Expanded(
                                          child: Column(
                                            crossAxisAlignment:
                                                CrossAxisAlignment.start,
                                            children: [
                                              Text(
                                                request.user.displayName,
                                                style: theme
                                                    .textTheme.titleSmall
                                                    ?.copyWith(
                                                  fontWeight: FontWeight.w700,
                                                ),
                                              ),
                                              Text(
                                                '@${request.user.username}',
                                                style: theme.textTheme.bodySmall
                                                    ?.copyWith(
                                                  color:
                                                      scheme.onSurfaceVariant,
                                                ),
                                              ),
                                            ],
                                          ),
                                        ),
                                        TextButton(
                                          onPressed: _working
                                              ? null
                                              : () => _reviewRequest(
                                                    request,
                                                    false,
                                                  ),
                                          child: Text(
                                            l10n.communityRejectButton,
                                          ),
                                        ),
                                        TextButton(
                                          onPressed: _working
                                              ? null
                                              : () => _reviewRequest(
                                                    request,
                                                    true,
                                                  ),
                                          child: Text(
                                            l10n.communityApproveButton,
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                ),
                              ),
                            const SizedBox(height: 8),
                          ],
                          AppCard(
                            padding: const EdgeInsets.all(12),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  children: [
                                    Icon(
                                      Icons.verified_user_outlined,
                                      size: 18,
                                      color: scheme.primary,
                                    ),
                                    const SizedBox(width: 8),
                                    Text(
                                      l10n.communityMembersTitle,
                                      style:
                                          theme.textTheme.titleSmall?.copyWith(
                                        fontWeight: FontWeight.w700,
                                      ),
                                    ),
                                  ],
                                ),
                                const SizedBox(height: 8),
                                ...?community.members?.map(
                                  (member) => _memberTile(
                                    l10n,
                                    theme,
                                    community,
                                    member,
                                  ),
                                ),
                              ],
                            ),
                          ),
                          const SizedBox(height: 16),
                          if (!community.isOwner) ...[
                            OutlinedButton.icon(
                              onPressed: _working ? null : _leave,
                              icon: const Icon(Icons.exit_to_app_rounded),
                              label: Text(l10n.communityLeaveButton),
                            ),
                            const SizedBox(height: 8),
                          ] else
                            Padding(
                              padding: const EdgeInsets.only(bottom: 8),
                              child: Text(
                                l10n.communityOwnerCannotLeave,
                                textAlign: TextAlign.center,
                                style: theme.textTheme.bodySmall?.copyWith(
                                  color: scheme.onSurfaceVariant,
                                ),
                              ),
                            ),
                        ],
                      ],
                    ),
    );
  }

  Widget _memberTile(
    AppLocalizations l10n,
    ThemeData theme,
    Community community,
    CommunityMember member,
  ) {
    final currentUserId = ref.read(authControllerProvider).user?.id ?? '';
    final isSelf = member.id == currentUserId;
    final canRemove = community.canManage &&
        !isSelf &&
        !member.isOwner &&
        (community.isOwner || !member.isAdmin);
    final canChangeRole = community.isOwner && !isSelf && !member.isOwner;
    final hasMenu = canRemove || canChangeRole;

    return ListTile(
      contentPadding: EdgeInsets.zero,
      leading: ProfileAvatar(
        displayName: member.displayName,
        avatarUrl: member.avatarUrl,
        size: 40,
      ),
      title: Text(member.displayName),
      subtitle: Text(
        '@${member.username} · ${_roleLabel(l10n, member.role)}',
        style: theme.textTheme.bodySmall,
      ),
      trailing: hasMenu
          ? PopupMenuButton<String>(
              enabled: !_working,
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
                if (canChangeRole)
                  if (member.role != 'admin')
                    PopupMenuItem(
                      value: 'admin',
                      child: Text(l10n.communityMakeAdmin),
                    )
                  else
                    PopupMenuItem(
                      value: 'member',
                      child: Text(l10n.communityMakeMember),
                    ),
                if (canRemove)
                  PopupMenuItem(
                    value: 'remove',
                    child: Text(l10n.communityRemoveMember),
                  ),
              ],
            )
          : null,
    );
  }
}
