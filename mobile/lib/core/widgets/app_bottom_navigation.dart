import 'package:material_ui/material_ui.dart';

import '../theme/app_semantic_colors.dart';

/// A destination in [AppBottomNavigation].
@immutable
class AppNavDestination {
  const AppNavDestination({
    required this.label,
    required this.icon,
    this.selectedIcon,
  });

  final String label;
  final IconData icon;
  final IconData? selectedIcon;
}

/// Center action of [AppBottomNavigation] (the raised "Lemon" button in the
/// approved Stitch designs).
@immutable
class AppCenterAction {
  const AppCenterAction({
    required this.label,
    required this.icon,
    required this.onPressed,
  });

  final String label;
  final IconData icon;
  final VoidCallback onPressed;
}

/// LEMONLINK bottom navigation bar.
///
/// Matches the Stitch layout: four destinations and an optional raised,
/// circular center action between the second and third destinations. Touch
/// targets are at least 48 x 48 logical pixels. The selected destination uses
/// the accessible navigation color of the active theme.
class AppBottomNavigation extends StatelessWidget {
  const AppBottomNavigation({
    super.key,
    required this.destinations,
    required this.currentIndex,
    required this.onDestinationSelected,
    this.centerAction,
    this.height = 70,
  })  : assert(
          destinations.length == 4,
          'AppBottomNavigation needs exactly four destinations.',
        ),
        assert(
          currentIndex >= 0 && currentIndex < 4,
          'currentIndex must be between 0 and 3.',
        );

  final List<AppNavDestination> destinations;
  final int currentIndex;
  final ValueChanged<int> onDestinationSelected;
  final AppCenterAction? centerAction;
  final double height;

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    final children = <Widget>[];

    for (var i = 0; i < destinations.length; i++) {
      if (centerAction != null && i == 2) {
        children.add(_CenterActionItem(action: centerAction!));
      }
      children.add(
        Expanded(
          child: _NavDestinationItem(
            destination: destinations[i],
            isSelected: currentIndex == i,
            onTap: () => onDestinationSelected(i),
          ),
        ),
      );
    }

    return Material(
      color: colors.navBarBackground,
      child: DecoratedBox(
        decoration: BoxDecoration(
          border: Border(top: BorderSide(color: colors.divider)),
        ),
        child: SafeArea(
          top: false,
          child: SizedBox(height: height, child: Row(children: children)),
        ),
      ),
    );
  }
}

class _NavDestinationItem extends StatelessWidget {
  const _NavDestinationItem({
    required this.destination,
    required this.isSelected,
    required this.onTap,
  });

  final AppNavDestination destination;
  final bool isSelected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colors = context.appColors;
    final color = isSelected ? colors.navSelected : colors.navUnselected;

    return Semantics(
      button: true,
      selected: isSelected,
      label: destination.label,
      onTap: onTap,
      excludeSemantics: true,
      child: InkWell(
        onTap: onTap,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 56, minWidth: 48),
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 8),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Icon(
                  isSelected
                      ? (destination.selectedIcon ?? destination.icon)
                      : destination.icon,
                  size: 24,
                  color: color,
                ),
                const SizedBox(height: 2),
                Text(
                  destination.label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: theme.textTheme.labelSmall?.copyWith(
                    color: color,
                    fontSize: 11,
                    letterSpacing: 0,
                    fontWeight: isSelected ? FontWeight.w700 : FontWeight.w500,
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

class _CenterActionItem extends StatelessWidget {
  const _CenterActionItem({required this.action});

  final AppCenterAction action;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;

    return Semantics(
      button: true,
      label: action.label,
      onTap: action.onPressed,
      excludeSemantics: true,
      child: SizedBox(
        width: 76,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            SizedBox(
              width: 48,
              height: 48,
              child: Material(
                color: scheme.primary,
                shape: const CircleBorder(),
                clipBehavior: Clip.antiAlias,
                child: InkWell(
                  onTap: action.onPressed,
                  customBorder: const CircleBorder(),
                  child: Icon(action.icon, size: 23, color: scheme.onPrimary),
                ),
              ),
            ),
            const SizedBox(height: 1),
            Text(
              action.label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: theme.textTheme.labelSmall?.copyWith(
                color: scheme.onSurface,
                fontSize: 11,
                letterSpacing: 0,
                fontWeight: FontWeight.w600,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
