import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/config/api_config.dart';
import '../../core/theme/app_semantic_colors.dart';
import '../../core/widgets/widgets.dart';
import '../../l10n/generated/app_localizations.dart';
import '../auth/application/auth_controller.dart';
import '../profile/widgets/profile_content.dart';
import '../stories/stories_strip.dart';
import 'application/feed_controller.dart';
import 'application/feed_models.dart';

class FeedScreen extends ConsumerStatefulWidget {
  const FeedScreen({super.key});

  @override
  ConsumerState<FeedScreen> createState() => _FeedScreenState();
}

class _FeedScreenState extends ConsumerState<FeedScreen> {
  @override
  void initState() {
    super.initState();
    Future.microtask(() {
      if (mounted) ref.read(feedControllerProvider.notifier).load();
    });
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final state = ref.watch(feedControllerProvider);
    final user = ref.watch(authControllerProvider).user;
    final currentUserId = user?.id ?? '';
    final homeTitle = (user != null && user.displayName.isNotEmpty)
        ? l10n.homeWelcome(user.displayName)
        : l10n.homeTab;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(20, 12, 12, 4),
          child: AppSectionHeader(
            title: homeTitle,
            actionLabel: l10n.createPostButton,
            onAction: () => context.push('/posts/create'),
          ),
        ),
        const StoriesStrip(),
        Expanded(child: _buildBody(l10n, state, currentUserId)),
      ],
    );
  }

  Widget _buildBody(
    AppLocalizations l10n,
    FeedState state,
    String currentUserId,
  ) {
    switch (state.status) {
      case FeedStatus.initial:
        return const SizedBox.shrink();
      case FeedStatus.loading:
        return AppLoadingState(message: l10n.feedLoading);
      case FeedStatus.error:
        return AppEmptyState(
          icon: Icons.error_outline_rounded,
          title: l10n.feedLoadFailed,
          message: null,
          actionLabel: l10n.retryButton,
          onAction: () => ref.read(feedControllerProvider.notifier).load(),
        );
      case FeedStatus.success:
        if (state.posts.isEmpty) {
          return AppEmptyState(
            icon: Icons.dynamic_feed_outlined,
            title: l10n.feedEmptyTitle,
            message: l10n.feedEmptyMessage,
            actionLabel: l10n.createPostButton,
            onAction: () => context.push('/posts/create'),
          );
        }
        return RefreshIndicator(
          onRefresh: () =>
              ref.read(feedControllerProvider.notifier).load(silent: true),
          child: ListView.separated(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.fromLTRB(20, 8, 20, 24),
            itemCount: state.posts.length + (state.nextCursor != null ? 1 : 0),
            separatorBuilder: (_, __) => const SizedBox(height: 12),
            itemBuilder: (context, index) {
              if (index >= state.posts.length) {
                ref.read(feedControllerProvider.notifier).loadMore();
                return const Padding(
                  padding: EdgeInsets.all(16),
                  child: Center(child: CircularProgressIndicator()),
                );
              }
              final post = state.posts[index];
              return _PostCard(
                post: post,
                isOwner: post.author.id == currentUserId,
                isDeleting: state.isDeleting(post.id),
                onOpen: () => context.push('/posts/${post.id}'),
                onEdit: () => context.push('/posts/${post.id}/edit'),
                onDelete: () => _confirmDelete(post.id),
              );
            },
          ),
        );
    }
  }

  Future<void> _confirmDelete(String postId) async {
    final l10n = AppLocalizations.of(context);
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(l10n.deletePostConfirmTitle),
        content: Text(l10n.deletePostConfirmMessage),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: Text(l10n.cancelDialogButton),
          ),
          TextButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: Text(l10n.deletePostButton),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    final error =
        await ref.read(feedControllerProvider.notifier).deletePost(postId);
    if (!mounted) return;
    if (error != null) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(l10n.postDeleteFailed)),
      );
    }
  }
}

class _PostCard extends StatelessWidget {
  const _PostCard({
    required this.post,
    required this.isOwner,
    required this.isDeleting,
    required this.onOpen,
    required this.onEdit,
    required this.onDelete,
  });

  final FeedPost post;
  final bool isOwner;
  final bool isDeleting;
  final VoidCallback onOpen;
  final VoidCallback onEdit;
  final VoidCallback onDelete;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final colors = context.appColors;
    final media = ApiConfig.resolveMediaUrl(post.mediaUrl);

    return InkWell(
      borderRadius: BorderRadius.circular(16),
      onTap: onOpen,
      child: AppCard(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                ProfileAvatar(
                  displayName: post.author.displayName,
                  avatarUrl: post.author.avatarUrl,
                  size: 40,
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        post.author.displayName,
                        style: theme.textTheme.titleSmall?.copyWith(
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      Text(
                        '@${post.author.username}',
                        style: theme.textTheme.labelSmall?.copyWith(
                          color: scheme.onSurfaceVariant,
                        ),
                      ),
                    ],
                  ),
                ),
                if (isOwner)
                  IconButton(
                    tooltip: l10n.editPostButton,
                    onPressed: onEdit,
                    icon: const Icon(Icons.edit_outlined),
                  ),
                if (isOwner)
                  IconButton(
                    tooltip: l10n.deletePostButton,
                    onPressed: isDeleting ? null : onDelete,
                    icon: isDeleting
                        ? const SizedBox(
                            width: 18,
                            height: 18,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : const Icon(Icons.delete_outline_rounded),
                  ),
              ],
            ),
            if (post.body.trim().isNotEmpty) ...[
              const SizedBox(height: 10),
              Text(post.body, style: theme.textTheme.bodyMedium),
            ],
            if (media != null) ...[
              const SizedBox(height: 10),
              ClipRRect(
                borderRadius: BorderRadius.circular(12),
                child: Image.network(
                  media,
                  fit: BoxFit.cover,
                  errorBuilder: (_, __, ___) => Container(
                    height: 120,
                    color: colors.illustrationBackground,
                    child:
                        const Center(child: Icon(Icons.broken_image_outlined)),
                  ),
                ),
              ),
            ],
            const SizedBox(height: 8),
            Row(
              children: [
                Icon(
                  post.isPublic ? Icons.public_rounded : Icons.group_rounded,
                  size: 14,
                  color: scheme.onSurfaceVariant,
                ),
                const SizedBox(width: 4),
                Text(
                  post.isPublic
                      ? l10n.visibilityPublic
                      : l10n.visibilityConnections,
                  style: theme.textTheme.labelSmall?.copyWith(
                    color: scheme.onSurfaceVariant,
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
