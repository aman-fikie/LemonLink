import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/config/api_config.dart';
import '../../core/theme/app_semantic_colors.dart';
import '../../core/widgets/widgets.dart';
import '../../l10n/generated/app_localizations.dart';
import '../auth/application/auth_controller.dart';
import '../moderation/application/moderation_models.dart';
import '../moderation/moderation_actions.dart';
import '../profile/widgets/profile_content.dart';
import 'application/feed_controller.dart';
import 'application/feed_models.dart';

/// Full view of one post with visibility, media, and owner actions.
class PostDetailsScreen extends ConsumerWidget {
  const PostDetailsScreen({super.key, required this.postId});

  final String postId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final postAsync = ref.watch(postDetailsProvider(postId));
    final currentUserId = ref.watch(authControllerProvider).user?.id ?? '';

    return AppScaffold(
      appBar: AppBar(
        leading: AppIconButton(
          icon: Icons.arrow_back_rounded,
          tooltip: MaterialLocalizations.of(context).backButtonTooltip,
          onPressed: () {
            if (context.canPop()) {
              context.pop();
            } else {
              context.go('/home');
            }
          },
        ),
        title: Text(
          l10n.postDetailsTitle,
          style: theme.textTheme.titleMedium?.copyWith(
            fontWeight: FontWeight.w700,
          ),
        ),
        centerTitle: false,
        titleSpacing: 4,
        actions: [
          postAsync.maybeWhen(
            data: (post) => Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (post.author.id == currentUserId)
                  IconButton(
                    tooltip: l10n.editPostButton,
                    icon: const Icon(Icons.edit_outlined),
                    onPressed: () => context.push('/posts/${post.id}/edit'),
                  ),
                PopupMenuButton<String>(
                  tooltip: l10n.moderationReportTitle,
                  onSelected: (value) async {
                    if (value == 'report') {
                      openReportScreen(
                        context,
                        targetType: ReportTargetType.post,
                        targetId: post.id,
                      );
                    } else if (value == 'block') {
                      final blocked = await confirmBlockUser(
                        context,
                        ref,
                        userId: post.author.id,
                        displayName: post.author.displayName,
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
                      value: 'report',
                      child: Text(l10n.moderationReportPostAction),
                    ),
                    if (post.author.id != currentUserId)
                      PopupMenuItem(
                        value: 'block',
                        child: Text(l10n.moderationBlockAuthorAction),
                      ),
                  ],
                ),
              ],
            ),
            orElse: () => const SizedBox.shrink(),
          ),
        ],
      ),
      body: postAsync.when(
        loading: () => Center(
          child: AppLoadingState(message: l10n.feedLoading),
        ),
        error: (_, __) => AppEmptyState(
          icon: Icons.article_outlined,
          title: l10n.postNotAvailable,
          message: l10n.feedLoadFailed,
          actionLabel: l10n.retryButton,
          onAction: () => ref.invalidate(postDetailsProvider(postId)),
        ),
        data: (post) => _PostDetailsBody(
          post: post,
          isOwner: post.author.id == currentUserId,
          onDeleted: () {
            ref
                .read(feedControllerProvider.notifier)
                .removePostLocally(post.id);
            if (context.canPop()) {
              context.pop();
            } else {
              context.go('/home');
            }
          },
        ),
      ),
    );
  }
}

class _PostDetailsBody extends ConsumerStatefulWidget {
  const _PostDetailsBody({
    required this.post,
    required this.isOwner,
    required this.onDeleted,
  });

  final FeedPost post;
  final bool isOwner;
  final VoidCallback onDeleted;

  @override
  ConsumerState<_PostDetailsBody> createState() => _PostDetailsBodyState();
}

class _PostDetailsBodyState extends ConsumerState<_PostDetailsBody> {
  bool _deleting = false;

  Future<void> _confirmDelete() async {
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

    setState(() => _deleting = true);
    try {
      await ref.read(authControllerProvider.notifier).withAccessToken(
            (token) =>
                ref.read(feedApiProvider).deletePost(token, widget.post.id),
          );
      if (!mounted) return;
      widget.onDeleted();
    } catch (_) {
      if (!mounted) return;
      setState(() => _deleting = false);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(l10n.postDeleteFailed)),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final colors = context.appColors;
    final post = widget.post;
    final media = ApiConfig.resolveMediaUrl(post.mediaUrl);

    return SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(20, 12, 20, 24),
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 600),
          child: AppCard(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    ProfileAvatar(
                      displayName: post.author.displayName,
                      avatarUrl: post.author.avatarUrl,
                      size: 44,
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            post.author.displayName,
                            style: theme.textTheme.titleMedium?.copyWith(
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
                  ],
                ),
                if (post.body.trim().isNotEmpty) ...[
                  const SizedBox(height: 16),
                  SelectableText(post.body, style: theme.textTheme.bodyLarge),
                ],
                if (media != null) ...[
                  const SizedBox(height: 14),
                  ClipRRect(
                    borderRadius: BorderRadius.circular(12),
                    child: Image.network(
                      media,
                      fit: BoxFit.cover,
                      errorBuilder: (_, __, ___) => Container(
                        height: 160,
                        color: colors.illustrationBackground,
                        child: const Center(
                          child: Icon(Icons.broken_image_outlined),
                        ),
                      ),
                    ),
                  ),
                ],
                const SizedBox(height: 14),
                Row(
                  children: [
                    Icon(
                      post.isPublic
                          ? Icons.public_rounded
                          : Icons.group_rounded,
                      size: 16,
                      color: scheme.onSurfaceVariant,
                    ),
                    const SizedBox(width: 6),
                    Text(
                      post.isPublic
                          ? l10n.visibilityPublic
                          : l10n.visibilityConnections,
                      style: theme.textTheme.labelMedium?.copyWith(
                        color: scheme.onSurfaceVariant,
                      ),
                    ),
                  ],
                ),
                if (widget.isOwner) ...[
                  const SizedBox(height: 16),
                  OutlinedButton.icon(
                    onPressed: _deleting ? null : _confirmDelete,
                    icon: _deleting
                        ? const SizedBox(
                            width: 16,
                            height: 16,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : const Icon(Icons.delete_outline_rounded),
                    label: Text(l10n.deletePostButton),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}
