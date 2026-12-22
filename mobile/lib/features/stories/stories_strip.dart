import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../l10n/generated/app_localizations.dart';
import '../auth/application/auth_controller.dart';
import '../profile/widgets/profile_content.dart';
import 'application/stories_controller.dart';
import 'application/stories_models.dart';

/// Horizontal stories row shown at the top of the Home feed, following the
/// approved Stitch layout: an "Your story" add button followed by one ring
/// per author with active stories.
class StoriesStrip extends ConsumerStatefulWidget {
  const StoriesStrip({super.key});

  @override
  ConsumerState<StoriesStrip> createState() => _StoriesStripState();
}

class _StoriesStripState extends ConsumerState<StoriesStrip> {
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

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final state = ref.watch(storiesControllerProvider);
    final currentUserId = ref.watch(authControllerProvider).user?.id ?? '';
    final groups = state.status == StoriesStatus.success
        ? state.groups
        : const <StoryGroup>[];
    final ownGroup =
        currentUserId.isEmpty ? null : state.groupForUser(currentUserId);
    final otherGroups = groups
        .where((group) =>
            currentUserId.isEmpty || group.author.id != currentUserId)
        .toList();

    return SizedBox(
      height: 108,
      child: ListView(
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.fromLTRB(20, 8, 20, 4),
        children: [
          if (ownGroup != null)
            _StoryRing(
              group: ownGroup,
              label: l10n.yourStoryLabel,
              highlighted: state.ownStoryHighlighted,
              onTap: () => context.push('/stories/${ownGroup.author.id}'),
              onAdd: () => context.push('/stories/create'),
              addTooltip: l10n.addStoryButton,
            )
          else
            _AddStoryTile(
              label: l10n.yourStoryLabel,
              tooltip: l10n.addStoryButton,
              onTap: () => context.push('/stories/create'),
            ),
          for (final group in otherGroups)
            _StoryRing(
              group: group,
              onTap: () => context.push('/stories/${group.author.id}'),
            ),
        ],
      ),
    );
  }
}

class _AddStoryTile extends StatelessWidget {
  const _AddStoryTile({
    required this.label,
    required this.tooltip,
    required this.onTap,
  });

  final String label;
  final String tooltip;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;

    return Padding(
      padding: const EdgeInsets.only(right: 14),
      child: Tooltip(
        message: tooltip,
        child: InkWell(
          borderRadius: BorderRadius.circular(14),
          onTap: onTap,
          child: SizedBox(
            width: 68,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  width: 60,
                  height: 60,
                  decoration: BoxDecoration(
                    color: scheme.surfaceContainerHighest,
                    shape: BoxShape.circle,
                    border:
                        Border.all(color: scheme.outlineVariant, width: 1.5),
                  ),
                  child: Icon(
                    Icons.add_rounded,
                    color: scheme.primary,
                    size: 28,
                  ),
                ),
                const SizedBox(height: 6),
                Text(
                  label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  textAlign: TextAlign.center,
                  style: theme.textTheme.labelSmall?.copyWith(
                    color: scheme.onSurface,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _StoryRing extends StatelessWidget {
  const _StoryRing({
    required this.group,
    required this.onTap,
    this.label,
    this.highlighted = false,
    this.onAdd,
    this.addTooltip,
  });

  final StoryGroup group;
  final VoidCallback onTap;
  final String? label;
  final bool highlighted;
  final VoidCallback? onAdd;
  final String? addTooltip;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final fallbackName = group.author.displayName.trim().split(RegExp(r'\s+'));
    final resolvedLabel = label ??
        (fallbackName.isNotEmpty && fallbackName.first.isNotEmpty
            ? fallbackName.first
            : group.author.username);

    return Padding(
      padding: const EdgeInsets.only(right: 14),
      child: InkWell(
        borderRadius: BorderRadius.circular(14),
        onTap: onTap,
        child: SizedBox(
          width: 68,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              AnimatedScale(
                scale: highlighted ? 1.08 : 1.0,
                duration: const Duration(milliseconds: 350),
                curve: highlighted ? Curves.easeOutBack : Curves.easeOutCubic,
                child: Stack(
                  clipBehavior: Clip.none,
                  children: [
                    AnimatedContainer(
                      duration: const Duration(milliseconds: 400),
                      curve: Curves.easeOutCubic,
                      padding: const EdgeInsets.all(2.5),
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        border: Border.all(
                          color: highlighted ? scheme.tertiary : scheme.primary,
                          width: highlighted ? 3 : 2,
                        ),
                        boxShadow: highlighted
                            ? [
                                BoxShadow(
                                  color:
                                      scheme.tertiary.withValues(alpha: 0.45),
                                  blurRadius: 12,
                                  spreadRadius: 2,
                                ),
                              ]
                            : const [],
                      ),
                      child: ProfileAvatar(
                        displayName: group.author.displayName,
                        avatarUrl: group.author.avatarUrl,
                        size: 54,
                      ),
                    ),
                    if (onAdd != null)
                      Positioned(
                        right: -2,
                        bottom: -2,
                        child: Tooltip(
                          message: addTooltip ?? '',
                          child: InkWell(
                            customBorder: const CircleBorder(),
                            onTap: onAdd,
                            child: Container(
                              width: 22,
                              height: 22,
                              decoration: BoxDecoration(
                                color: scheme.primary,
                                shape: BoxShape.circle,
                                border: Border.all(
                                  color: scheme.surface,
                                  width: 2,
                                ),
                              ),
                              child: Icon(
                                Icons.add_rounded,
                                size: 14,
                                color: scheme.onPrimary,
                              ),
                            ),
                          ),
                        ),
                      ),
                  ],
                ),
              ),
              const SizedBox(height: 6),
              Text(
                resolvedLabel,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                textAlign: TextAlign.center,
                style: theme.textTheme.labelSmall?.copyWith(
                  color: scheme.onSurface,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
