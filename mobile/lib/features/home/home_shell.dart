import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/widgets/widgets.dart';
import '../../l10n/generated/app_localizations.dart';
import '../auth/application/auth_controller.dart';
import '../discovery/discover_people_screen.dart';
import '../messaging/application/messaging_realtime.dart';
import '../messaging/messages_screen.dart';
import '../notifications/application/notifications_controller.dart';
import '../profile/profile_screen.dart';
import '../feed/feed_screen.dart';

/// Selected bottom navigation tab of the home shell.
final homeTabProvider = StateProvider<int>((ref) => 0);

/// Main shell with the shared LEMONLINK bottom navigation: Home, Discover,
/// Lemon (center action), Messages, and Profile.
class HomeShell extends ConsumerStatefulWidget {
  const HomeShell({super.key});

  @override
  ConsumerState<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends ConsumerState<HomeShell> {
  @override
  void initState() {
    super.initState();
    Future<void>.microtask(() {
      if (mounted) {
        ref.read(notificationsControllerProvider.notifier).load();
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final index = ref.watch(homeTabProvider);
    final l10n = AppLocalizations.of(context);
    final unreadCount =
        ref.watch(notificationsControllerProvider.select((s) => s.unreadCount));

    return Scaffold(
      appBar: AppBar(
        title: const LemonWordmark(markSize: 26, fontSize: 15),
        actions: [
          Stack(
            clipBehavior: Clip.none,
            children: [
              IconButton(
                tooltip: l10n.notificationsTitle,
                icon: const Icon(Icons.notifications_none_rounded),
                onPressed: () => context.push('/notifications'),
              ),
              if (unreadCount > 0)
                Positioned(
                  right: 4,
                  top: 4,
                  child: IgnorePointer(
                    child: Container(
                      key: const ValueKey('notification-unread-badge'),
                      constraints: const BoxConstraints(minWidth: 18),
                      height: 18,
                      padding: const EdgeInsets.symmetric(horizontal: 5),
                      alignment: Alignment.center,
                      decoration: BoxDecoration(
                        color: Theme.of(context).colorScheme.error,
                        borderRadius: BorderRadius.circular(9),
                      ),
                      child: Text(
                        unreadCount > 99 ? '99+' : '$unreadCount',
                        style: TextStyle(
                          color: Theme.of(context).colorScheme.onError,
                          fontSize: 10,
                          fontWeight: FontWeight.w800,
                          height: 1,
                        ),
                      ),
                    ),
                  ),
                ),
            ],
          ),
          IconButton(
            tooltip: l10n.logoutButton,
            icon: const Icon(Icons.logout_rounded),
            onPressed: () async {
              ref.read(messagingRealtimeProvider).disconnect();
              await ref.read(authControllerProvider.notifier).logout();
              if (context.mounted) {
                context.go('/login');
              }
            },
          ),
        ],
      ),
      body: IndexedStack(
        index: index,
        children: [
          const FeedScreen(),
          const DiscoverPeopleScreen(),
          MessagesScreen(active: index == 2),
          const ProfileScreen(),
        ],
      ),
      bottomNavigationBar: AppBottomNavigation(
        currentIndex: index,
        onDestinationSelected: (value) {
          ref.read(homeTabProvider.notifier).state = value;
        },
        centerAction: AppCenterAction(
          label: l10n.lemonTab,
          icon: Icons.eco_rounded,
          onPressed: () => context.push('/exchange'),
        ),
        destinations: [
          AppNavDestination(
            label: l10n.homeTab,
            icon: Icons.home_outlined,
            selectedIcon: Icons.home_rounded,
          ),
          AppNavDestination(
            label: l10n.discoverTab,
            icon: Icons.explore_outlined,
            selectedIcon: Icons.explore,
          ),
          AppNavDestination(
            label: l10n.messagesTab,
            icon: Icons.chat_bubble_outline_rounded,
            selectedIcon: Icons.chat_bubble_rounded,
          ),
          AppNavDestination(
            label: l10n.profileTab,
            icon: Icons.person_outline_rounded,
            selectedIcon: Icons.person_rounded,
          ),
        ],
      ),
    );
  }
}
