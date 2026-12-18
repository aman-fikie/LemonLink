import 'package:material_ui/material_ui.dart';

import '../../../core/config/api_config.dart';
import '../../../core/theme/app_semantic_colors.dart';
import '../../../core/widgets/widgets.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../application/profile_models.dart';

String _initials(String name) {
  final parts = name
      .trim()
      .split(RegExp(r'\s+'))
      .where((part) => part.isNotEmpty)
      .toList();
  if (parts.isEmpty) {
    return '?';
  }
  final first = parts.first.characters.first;
  final second = parts.length > 1 ? parts[1].characters.first : '';
  return '$first$second'.toUpperCase();
}

/// Circular profile photo with an initials fallback. Uses the resolved media
/// URL and falls back cleanly when the image is missing or cannot load.
class ProfileAvatar extends StatelessWidget {
  const ProfileAvatar({
    super.key,
    required this.displayName,
    this.avatarUrl,
    this.size = 88,
  });

  final String displayName;
  final String? avatarUrl;
  final double size;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colors = context.appColors;
    final resolved = ApiConfig.resolveMediaUrl(avatarUrl);

    final fallback = Container(
      width: size,
      height: size,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        color: colors.chipBackground,
        shape: BoxShape.circle,
        border: Border.all(color: colors.focusBorder, width: 1.5),
      ),
      child: Text(
        _initials(displayName),
        style: theme.textTheme.titleLarge?.copyWith(
          color: colors.onChipBackground,
          fontWeight: FontWeight.w800,
          fontSize: size * 0.32,
        ),
      ),
    );

    return ClipOval(
      child: SizedBox(
        width: size,
        height: size,
        child: resolved == null
            ? fallback
            : Image.network(
                resolved,
                fit: BoxFit.cover,
                errorBuilder: (_, __, ___) => fallback,
              ),
      ),
    );
  }
}

/// Shared profile layout following the approved Stitch profile screen:
/// cover area, avatar, display name, @username, bio, optional action button,
/// and a Public Posts section. Posts are not implemented yet, so the section
/// shows an honest placeholder instead of sample content.
class ProfileContent extends StatelessWidget {
  const ProfileContent({
    super.key,
    required this.profile,
    this.action,
  });

  final PublicProfile profile;
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final colors = context.appColors;
    final cover = ApiConfig.resolveMediaUrl(profile.coverUrl);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ClipRRect(
          borderRadius: BorderRadius.circular(20),
          child: SizedBox(
            height: 150,
            child: cover == null
                ? Container(
                    decoration: BoxDecoration(
                      gradient: LinearGradient(
                        begin: Alignment.topLeft,
                        end: Alignment.bottomRight,
                        colors: [
                          scheme.surfaceContainerHigh,
                          colors.illustrationBackground,
                        ],
                      ),
                      border: Border.all(color: colors.surfaceBorder),
                      borderRadius: BorderRadius.circular(20),
                    ),
                    child: Center(
                      child: Icon(
                        Icons.eco_rounded,
                        size: 40,
                        color: colors.link,
                      ),
                    ),
                  )
                : Image.network(
                    cover,
                    fit: BoxFit.cover,
                    errorBuilder: (_, __, ___) => Container(
                      color: colors.illustrationBackground,
                      child: Center(
                        child: Icon(
                          Icons.eco_rounded,
                          size: 40,
                          color: colors.link,
                        ),
                      ),
                    ),
                  ),
          ),
        ),
        const SizedBox(height: 16),
        Row(
          crossAxisAlignment: CrossAxisAlignment.center,
          children: [
            ProfileAvatar(
              displayName: profile.displayName,
              avatarUrl: profile.avatarUrl,
            ),
            const SizedBox(width: 16),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    profile.displayName,
                    style: theme.textTheme.headlineSmall?.copyWith(
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    '@${profile.username}',
                    style: theme.textTheme.bodyMedium?.copyWith(
                      color: scheme.onSurfaceVariant,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
        const SizedBox(height: 14),
        Text(
          (profile.bio == null || profile.bio!.trim().isEmpty)
              ? l10n.profileBioEmpty
              : profile.bio!.trim(),
          style: theme.textTheme.bodyMedium?.copyWith(
            color: scheme.onSurfaceVariant,
            height: 1.4,
          ),
        ),
        if (action != null) ...[
          const SizedBox(height: 16),
          action!,
        ],
        const SizedBox(height: 24),
        AppSectionHeader(title: l10n.publicPosts),
        const SizedBox(height: 8),
        AppCard(
          padding: const EdgeInsets.all(8),
          child: AppEmptyState(
            compact: true,
            icon: Icons.dynamic_feed_outlined,
            title: l10n.postsComingSoon,
          ),
        ),
      ],
    );
  }
}
