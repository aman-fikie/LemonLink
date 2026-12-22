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
import 'application/stories_controller.dart';
import 'application/stories_models.dart';

/// Full-screen viewer for one author's active stories. The viewer can move
/// between the author's stories and delete an own story.
class StoryViewerScreen extends ConsumerStatefulWidget {
  const StoryViewerScreen({super.key, required this.userId});

  final String userId;

  @override
  ConsumerState<StoryViewerScreen> createState() => _StoryViewerScreenState();
}

class _StoryViewerScreenState extends ConsumerState<StoryViewerScreen> {
  int _index = 0;

  @override
  void initState() {
    super.initState();
    Future.microtask(() {
      if (!mounted) return;
      final state = ref.read(storiesControllerProvider);
      if (state.status == StoriesStatus.initial) {
        ref.read(storiesControllerProvider.notifier).load();
      }
    });
  }

  Future<void> _confirmDelete(Story story) async {
    final l10n = AppLocalizations.of(context);
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(l10n.deleteStoryConfirmTitle),
        content: Text(l10n.deleteStoryConfirmMessage),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: Text(l10n.cancelDialogButton),
          ),
          TextButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: Text(l10n.deleteStoryButton),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;

    final error = await ref
        .read(storiesControllerProvider.notifier)
        .deleteStory(story.id);
    if (!mounted) return;
    if (error != null) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(l10n.storyDeleteFailed)),
      );
      return;
    }

    final group =
        ref.read(storiesControllerProvider).groupForUser(widget.userId);
    if (group == null || group.stories.isEmpty) {
      if (context.canPop()) {
        context.pop();
      } else {
        context.go('/home');
      }
      return;
    }
    setState(() {
      if (_index >= group.stories.length) {
        _index = group.stories.length - 1;
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final state = ref.watch(storiesControllerProvider);
    final currentUserId = ref.watch(authControllerProvider).user?.id ?? '';
    final group = state.groupForUser(widget.userId);

    if (group == null || group.stories.isEmpty) {
      if (state.status == StoriesStatus.loading ||
          state.status == StoriesStatus.initial) {
        return Scaffold(
          appBar: AppBar(title: Text(l10n.storiesTitle)),
          body: AppLoadingState(message: l10n.storyLoading),
        );
      }
      return Scaffold(
        appBar: AppBar(title: Text(l10n.storiesTitle)),
        body: AppEmptyState(
          icon: Icons.auto_stories_outlined,
          title: l10n.storyNotAvailable,
          message: null,
          actionLabel: l10n.retryButton,
          onAction: () => ref.read(storiesControllerProvider.notifier).load(),
        ),
      );
    }

    final stories = group.stories;
    final index = _index.clamp(0, stories.length - 1);
    final story = stories[index];
    final isOwner = story.isOwnedBy(currentUserId);
    final media = ApiConfig.resolveMediaUrl(story.mediaUrl);
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final colors = context.appColors;

    return Scaffold(
      appBar: AppBar(
        title: Row(
          children: [
            ProfileAvatar(
              displayName: group.author.displayName,
              avatarUrl: group.author.avatarUrl,
              size: 32,
            ),
            const SizedBox(width: 8),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    group.author.displayName,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: theme.textTheme.titleSmall?.copyWith(
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  Text(
                    '@${group.author.username}',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: theme.textTheme.labelSmall?.copyWith(
                      color: scheme.onSurfaceVariant,
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
        actions: [
          if (isOwner)
            IconButton(
              tooltip: l10n.deleteStoryButton,
              onPressed: state.isDeleting(story.id)
                  ? null
                  : () => _confirmDelete(story),
              icon: state.isDeleting(story.id)
                  ? const SizedBox(
                      width: 18,
                      height: 18,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Icon(Icons.delete_outline_rounded),
            ),
          PopupMenuButton<String>(
            tooltip: l10n.moderationReportTitle,
            onSelected: (value) async {
              if (value == 'report') {
                openReportScreen(
                  context,
                  targetType: ReportTargetType.story,
                  targetId: story.id,
                );
              } else if (value == 'block') {
                final blocked = await confirmBlockUser(
                  context,
                  ref,
                  userId: group.author.id,
                  displayName: group.author.displayName,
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
                child: Text(l10n.moderationReportStoryAction),
              ),
              if (!isOwner)
                PopupMenuItem(
                  value: 'block',
                  child: Text(l10n.moderationBlockAuthorAction),
                ),
            ],
          ),
        ],
      ),
      body: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
            child: Row(
              children: [
                for (var i = 0; i < stories.length; i++) ...[
                  if (i > 0) const SizedBox(width: 4),
                  Expanded(
                    child: LinearProgressIndicator(
                      value: i <= index ? 1 : 0,
                      minHeight: 3,
                      backgroundColor: scheme.surfaceContainerHighest,
                    ),
                  ),
                ],
              ],
            ),
          ),
          Expanded(
            child: Container(
              color: colors.illustrationBackground,
              child: media == null
                  ? Center(
                      child: Padding(
                        padding: const EdgeInsets.all(24),
                        child: Text(
                          story.caption ?? '',
                          textAlign: TextAlign.center,
                          style: theme.textTheme.titleLarge,
                        ),
                      ),
                    )
                  : Center(
                      child: AspectRatio(
                        aspectRatio: 9 / 16,
                        child: ClipRRect(
                          borderRadius: BorderRadius.circular(16),
                          child: Image.network(
                            media,
                            fit: BoxFit.cover,
                            width: double.infinity,
                            height: double.infinity,
                            errorBuilder: (_, __, ___) => Center(
                              child: Icon(
                                Icons.broken_image_outlined,
                                size: 48,
                                color: scheme.onSurfaceVariant,
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 12, 20, 16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (media != null &&
                    story.caption != null &&
                    story.caption!.trim().isNotEmpty) ...[
                  Text(story.caption!.trim(),
                      style: theme.textTheme.bodyMedium),
                  const SizedBox(height: 8),
                ],
                Row(
                  children: [
                    Icon(
                      story.isPublic
                          ? Icons.public_rounded
                          : Icons.group_rounded,
                      size: 14,
                      color: scheme.onSurfaceVariant,
                    ),
                    const SizedBox(width: 4),
                    Expanded(
                      child: Text(
                        story.isPublic
                            ? l10n.visibilityPublic
                            : l10n.visibilityConnections,
                        style: theme.textTheme.labelSmall?.copyWith(
                          color: scheme.onSurfaceVariant,
                        ),
                      ),
                    ),
                    IconButton(
                      tooltip: l10n.previousStory,
                      onPressed: index > 0
                          ? () => setState(() => _index = index - 1)
                          : null,
                      icon: const Icon(Icons.chevron_left_rounded),
                    ),
                    Text(
                      '${index + 1}/${stories.length}',
                      style: theme.textTheme.labelMedium,
                    ),
                    IconButton(
                      tooltip: l10n.nextStory,
                      onPressed: index < stories.length - 1
                          ? () => setState(() => _index = index + 1)
                          : null,
                      icon: const Icon(Icons.chevron_right_rounded),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
