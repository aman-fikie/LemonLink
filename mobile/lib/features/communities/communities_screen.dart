import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/widgets/widgets.dart';
import '../../l10n/generated/app_localizations.dart';
import '../profile/widgets/profile_content.dart';
import 'application/community_controller.dart';
import 'application/community_error_text.dart';
import 'application/community_models.dart';

class CommunitiesScreen extends ConsumerStatefulWidget {
  const CommunitiesScreen({super.key});

  @override
  ConsumerState<CommunitiesScreen> createState() => _CommunitiesScreenState();
}

class _CommunitiesScreenState extends ConsumerState<CommunitiesScreen> {
  final _searchController = TextEditingController();

  @override
  void initState() {
    super.initState();
    Future<void>.microtask(() {
      if (mounted) {
        ref.read(communityListControllerProvider.notifier).load();
      }
    });
  }

  @override
  void dispose() {
    _searchController.dispose();
    super.dispose();
  }

  void _submitSearch() {
    ref
        .read(communityListControllerProvider.notifier)
        .search(_searchController.text);
    FocusScope.of(context).unfocus();
  }

  Future<void> _openCreate() async {
    final created = await context.push<Community>('/communities/create');
    if (!mounted || created == null) {
      return;
    }
    ref.read(communityListControllerProvider.notifier).load(silent: true);
    await context.push('/communities/${created.id}');
    if (mounted) {
      ref.read(communityListControllerProvider.notifier).load(silent: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final state = ref.watch(communityListControllerProvider);

    return AppScaffold(
      scrollable: false,
      appBar: AppBar(
        title: Text(l10n.communitiesTitle),
        actions: [
          TextButton.icon(
            onPressed: _openCreate,
            icon: const Icon(Icons.add_rounded),
            label: Text(l10n.newCommunityButton),
          ),
        ],
      ),
      body: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.only(top: 4, bottom: 12),
            child: LayoutBuilder(
              builder: (context, constraints) {
                final field = AppTextField(
                  controller: _searchController,
                  label: l10n.communitiesSearchHint,
                  hintText: l10n.communitiesSearchHint,
                  prefixIcon: Icons.search_rounded,
                  textInputAction: TextInputAction.search,
                  onFieldSubmitted: (_) => _submitSearch(),
                );
                final button = AppButton(
                  label: l10n.searchButton,
                  isExpanded: false,
                  onPressed: _submitSearch,
                );
                if (constraints.maxWidth < 360) {
                  return Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      field,
                      const SizedBox(height: 8),
                      AppButton(
                        label: l10n.searchButton,
                        onPressed: _submitSearch,
                      ),
                    ],
                  );
                }
                return Row(
                  children: [
                    Expanded(child: field),
                    const SizedBox(width: 12),
                    button,
                  ],
                );
              },
            ),
          ),
          Expanded(child: _buildBody(l10n, state)),
        ],
      ),
    );
  }

  Widget _buildBody(AppLocalizations l10n, CommunityListState state) {
    switch (state.status) {
      case CommunityListStatus.initial:
        return const SizedBox.shrink();
      case CommunityListStatus.loading:
        return AppLoadingState(message: l10n.communitiesLoading);
      case CommunityListStatus.error:
        return AppEmptyState(
          icon: Icons.error_outline_rounded,
          title: l10n.communitiesLoadFailed,
          message: communityErrorMessage(l10n, state.error),
          actionLabel: l10n.retryButton,
          onAction: () {
            ref.read(communityListControllerProvider.notifier).load();
          },
        );
      case CommunityListStatus.success:
        if (state.communities.isEmpty) {
          return AppEmptyState(
            icon: Icons.diversity_3_outlined,
            title: l10n.communitiesEmptyTitle,
            message: l10n.communitiesEmptyMessage,
            actionLabel: l10n.newCommunityButton,
            onAction: _openCreate,
          );
        }
        return RefreshIndicator(
          onRefresh: () => ref
              .read(communityListControllerProvider.notifier)
              .load(silent: true),
          child: ListView.separated(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.only(bottom: 24),
            itemCount: state.communities.length,
            separatorBuilder: (_, __) => const SizedBox(height: 12),
            itemBuilder: (context, index) {
              final community = state.communities[index];
              return _CommunityTile(
                community: community,
                onTap: () async {
                  await context.push('/communities/${community.id}');
                  if (mounted) {
                    ref
                        .read(communityListControllerProvider.notifier)
                        .load(silent: true);
                  }
                },
              );
            },
          ),
        );
    }
  }
}

class _CommunityTile extends StatelessWidget {
  const _CommunityTile({required this.community, required this.onTap});

  final Community community;
  final VoidCallback onTap;

  String? _statusLabel(AppLocalizations l10n, Community community) {
    if (community.isMember) {
      switch (community.myRole) {
        case 'owner':
          return l10n.communityRoleOwner;
        case 'admin':
          return l10n.communityRoleAdmin;
        default:
          return l10n.communityRoleMember;
      }
    }
    return switch (community.myRequestStatus) {
      'pending' => l10n.communityJoinPending,
      'rejected' => l10n.communityJoinRejected,
      _ => null,
    };
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final status = _statusLabel(l10n, community);

    return AppCard(
      padding: const EdgeInsets.all(12),
      onTap: onTap,
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          ProfileAvatar(
            displayName: community.name,
            avatarUrl: community.avatarUrl,
            size: 52,
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  community.name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: theme.textTheme.titleSmall?.copyWith(
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  '${community.category} · ${l10n.memberCount(community.memberCount)}',
                  style: theme.textTheme.labelSmall?.copyWith(
                    color: scheme.onSurfaceVariant,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  community.description,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: scheme.onSurfaceVariant,
                  ),
                ),
                if (status != null) ...[
                  const SizedBox(height: 6),
                  Text(
                    status,
                    style: theme.textTheme.labelSmall?.copyWith(
                      color: scheme.primary,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(width: 8),
          const Icon(Icons.chevron_right_rounded),
        ],
      ),
    );
  }
}
