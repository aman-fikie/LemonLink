import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../features/auth/application/auth_controller.dart';
import '../../features/auth/login_screen.dart';
import '../../features/auth/profile_setup_screen.dart';
import '../../features/auth/register_screen.dart';
import '../../features/auth/welcome_screen.dart';
import '../../features/communities/communities_screen.dart';
import '../../features/communities/community_details_screen.dart';
import '../../features/communities/create_community_screen.dart';
import '../../features/home/home_shell.dart';
import '../../features/onboarding/onboarding_screen.dart';
import '../../features/profile/edit_profile_screen.dart';
import '../../features/profile/public_profile_screen.dart';
import '../../features/discovery/my_qr_code_screen.dart';
import '../../features/discovery/qr_scanner_screen.dart';
import '../../features/exchange/lemon_exchange_screen.dart';
import '../../features/messaging/call_screen.dart';
import '../../features/messaging/chat_screen.dart';
import '../../features/messaging/group_chat_screen.dart';
import '../../features/messaging/incoming_call_screen.dart';
import '../../features/notifications/notifications_screen.dart';
import '../../features/feed/create_post_screen.dart';
import '../../features/feed/edit_post_screen.dart';
import '../../features/feed/post_details_screen.dart';
import '../../features/messaging/group_details_screen.dart';
import '../../features/moderation/blocked_users_screen.dart';
import '../../features/moderation/moderation_screen.dart';
import '../../features/moderation/my_reports_screen.dart';
import '../../features/moderation/report_screen.dart';
import '../../features/settings/settings_screen.dart';
import '../../features/stories/create_story_screen.dart';
import '../../features/stories/story_viewer_screen.dart';
import '../../features/splash/splash_screen.dart';

/// Routes that require an authenticated session.
const Set<String> protectedRoutes = {
  '/home',
  '/profile-setup',
  '/profile/edit',
  '/settings',
  '/discover/qr',
  '/discover/scan',
  '/exchange',
};

/// `/profile/:username` and `/chats/:id` need a session too, without
/// hard-coding usernames or conversation ids.
bool isProtectedLocation(String location) =>
    protectedRoutes.contains(location) ||
    location.startsWith('/profile/') ||
    location.startsWith('/chats/') ||
    location.startsWith('/groups/') ||
    location.startsWith('/communities') ||
    location.startsWith('/notifications') ||
    location.startsWith('/posts/') ||
    location.startsWith('/stories/') ||
    location.startsWith('/report/') ||
    location.startsWith('/blocked-users') ||
    location.startsWith('/reports') ||
    location.startsWith('/moderation');

/// Application routes with GoRouter redirects driven by the real auth state.
///
/// Protected routes redirect to `/login` when the user is signed out or the
/// session expires.
final appRouterProvider = Provider<GoRouter>((ref) {
  final refresh = ValueNotifier<int>(0);
  ref.listen(authControllerProvider, (_, __) => refresh.value++);
  ref.onDispose(refresh.dispose);

  return GoRouter(
    initialLocation: '/splash',
    refreshListenable: refresh,
    redirect: (context, state) {
      final auth = ref.read(authControllerProvider);
      final location = state.matchedLocation;
      if (!auth.isAuthenticated && isProtectedLocation(location)) {
        return '/login';
      }
      return null;
    },
    routes: [
      GoRoute(
        path: '/splash',
        builder: (context, state) => const SplashScreen(),
      ),
      GoRoute(
        path: '/onboarding',
        builder: (context, state) => const OnboardingScreen(),
      ),
      GoRoute(
        path: '/welcome',
        builder: (context, state) => const WelcomeScreen(),
      ),
      GoRoute(
        path: '/login',
        builder: (context, state) => const LoginScreen(),
      ),
      GoRoute(
        path: '/register',
        builder: (context, state) => const RegisterScreen(),
      ),
      GoRoute(
        path: '/profile-setup',
        builder: (context, state) => const ProfileSetupScreen(),
      ),
      GoRoute(
        path: '/profile/edit',
        builder: (context, state) => const EditProfileScreen(),
      ),
      GoRoute(
        path: '/settings',
        builder: (context, state) => const SettingsScreen(),
      ),
      GoRoute(
        path: '/profile/:username',
        builder: (context, state) => PublicProfileScreen(
          username: state.pathParameters['username'] ?? '',
        ),
      ),
      GoRoute(
        path: '/report/:targetType/:targetId',
        builder: (context, state) => ReportScreen(
          targetType: state.pathParameters['targetType'] ?? '',
          targetId: state.pathParameters['targetId'] ?? '',
        ),
      ),
      GoRoute(
        path: '/blocked-users',
        builder: (context, state) => const BlockedUsersScreen(),
      ),
      GoRoute(
        path: '/reports/mine',
        builder: (context, state) => const MyReportsScreen(),
      ),
      GoRoute(
        path: '/moderation',
        builder: (context, state) => const ModerationScreen(),
      ),
      GoRoute(
        path: '/moderation/reports/:id',
        builder: (context, state) => ModerationReportScreen(
          reportId: state.pathParameters['id'] ?? '',
        ),
      ),
      GoRoute(
        path: '/discover/qr',
        builder: (context, state) => const MyQrCodeScreen(),
      ),
      GoRoute(
        path: '/discover/scan',
        builder: (context, state) => const QrScannerScreen(),
      ),
      GoRoute(
        path: '/exchange',
        builder: (context, state) => const LemonExchangeScreen(),
      ),
      GoRoute(
        path: '/chats/:id',
        builder: (context, state) => ChatScreen(
          conversationId: state.pathParameters['id'] ?? '',
        ),
      ),
      GoRoute(
        path: '/communities',
        builder: (context, state) => const CommunitiesScreen(),
      ),
      GoRoute(
        path: '/communities/create',
        builder: (context, state) => const CreateCommunityScreen(),
      ),
      GoRoute(
        path: '/communities/:id',
        builder: (context, state) => CommunityDetailsScreen(
          communityId: state.pathParameters['id'] ?? '',
        ),
      ),
      GoRoute(
        path: '/groups/:id',
        builder: (context, state) => GroupChatScreen(
          groupId: state.pathParameters['id'] ?? '',
        ),
      ),
      GoRoute(
        path: '/groups/:id/details',
        builder: (context, state) => GroupDetailsScreen(
          groupId: state.pathParameters['id'] ?? '',
        ),
      ),
      GoRoute(
        path: '/calls/:id',
        builder: (context, state) => CallScreen(
          callId: state.pathParameters['id'] ?? '',
        ),
      ),
      GoRoute(
        path: '/calls/incoming/:id',
        builder: (context, state) => IncomingCallScreen(
          callId: state.pathParameters['id'] ?? '',
        ),
      ),
      GoRoute(
        path: '/stories/create',
        builder: (context, state) => const CreateStoryScreen(),
      ),
      GoRoute(
        path: '/stories/:userId',
        builder: (context, state) => StoryViewerScreen(
          userId: state.pathParameters['userId'] ?? '',
        ),
      ),
      GoRoute(
        path: '/posts/create',
        builder: (context, state) => const CreatePostScreen(),
      ),
      GoRoute(
        path: '/posts/:id',
        builder: (context, state) => PostDetailsScreen(
          postId: state.pathParameters['id'] ?? '',
        ),
      ),
      GoRoute(
        path: '/posts/:id/edit',
        builder: (context, state) => EditPostScreen(
          postId: state.pathParameters['id'] ?? '',
        ),
      ),
      GoRoute(
        path: '/notifications',
        builder: (context, state) => const NotificationsScreen(),
      ),
      GoRoute(
        path: '/home',
        builder: (context, state) => const HomeShell(),
      ),
    ],
  );
});
