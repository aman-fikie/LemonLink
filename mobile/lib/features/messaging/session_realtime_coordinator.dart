import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/router/app_router.dart';
import '../auth/application/auth_controller.dart';
import '../auth/application/auth_models.dart';
import 'application/calls_controller.dart';
import 'application/group_controller.dart';
import 'application/group_models.dart';
import 'application/messaging_realtime.dart';
import 'application/realtime_client.dart';

/// Keeps the shared Socket.IO connection alive for the signed-in session,
/// opens the incoming-call screen from any route when a call starts ringing,
/// and shows a short in-app banner when a new chat message arrives.
class SessionRealtimeCoordinator extends ConsumerStatefulWidget {
  const SessionRealtimeCoordinator({super.key, required this.child});

  final Widget child;

  @override
  ConsumerState<SessionRealtimeCoordinator> createState() =>
      _SessionRealtimeCoordinatorState();
}

class _SessionRealtimeCoordinatorState
    extends ConsumerState<SessionRealtimeCoordinator> {
  String? _handledIncomingCallId;
  Timer? _bannerTimer;
  _MessageBanner? _banner;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) {
        return;
      }
      if (ref.read(authControllerProvider).isAuthenticated) {
        unawaited(ref.read(messagingRealtimeProvider).ensureConnected());
      }
    });
  }

  @override
  void dispose() {
    _bannerTimer?.cancel();
    _realtimeSubscription?.cancel();
    super.dispose();
  }

  void _showBanner(_MessageBanner banner) {
    _bannerTimer?.cancel();
    setState(() => _banner = banner);
    _bannerTimer = Timer(const Duration(seconds: 4), () {
      if (mounted) {
        setState(() => _banner = null);
      }
    });
  }

  void _dismissBanner() {
    _bannerTimer?.cancel();
    if (mounted) {
      setState(() => _banner = null);
    }
  }

  void _openBanner(_MessageBanner banner) {
    _dismissBanner();
    final router = ref.read(appRouterProvider);
    if (banner.isGroup) {
      router.push('/groups/${banner.conversationId}');
    } else {
      router.push('/chats/${banner.conversationId}');
    }
  }

  @override
  Widget build(BuildContext context) {
    ref.listen<AuthState>(authControllerProvider, (previous, next) {
      if (next.isAuthenticated) {
        unawaited(ref.read(messagingRealtimeProvider).ensureConnected());
      } else if (next.sessionStatus == AuthSessionStatus.unauthenticated) {
        ref.read(messagingRealtimeProvider).disconnect();
        unawaited(ref.read(callControllerProvider.notifier).reset());
      }
    });

    ref.listen<CallState>(callControllerProvider, (previous, next) {
      if (next.phase == CallPhase.idle) {
        _handledIncomingCallId = null;
        return;
      }
      final call = next.call;
      if (next.direction == CallDirection.incoming &&
          next.phase == CallPhase.ringing &&
          call != null &&
          _handledIncomingCallId != call.id) {
        _handledIncomingCallId = call.id;
        final router = ref.read(appRouterProvider);
        final currentPath =
            router.routerDelegate.currentConfiguration.uri.path;
        final target = '/calls/incoming/${call.id}';
        if (currentPath != target) {
          WidgetsBinding.instance.addPostFrameCallback((_) {
            if (mounted) {
              unawaited(router.push(target));
            }
          });
        }
      }
    });

    // Listen to realtime events via the shared socket.
    _listenToRealtime();

    final topPadding = MediaQuery.of(context).padding.top + 8;

    return Stack(
      children: [
        widget.child,
        if (_banner != null)
          Positioned(
            top: topPadding,
            left: 12,
            right: 12,
            child: Material(
              color: Colors.transparent,
              child: GestureDetector(
                onTap: () => _openBanner(_banner!),
                child: Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 14,
                    vertical: 12,
                  ),
                  decoration: BoxDecoration(
                    color: Theme.of(context).colorScheme.surface,
                    borderRadius: BorderRadius.circular(14),
                    boxShadow: const [
                      BoxShadow(
                        color: Colors.black26,
                        blurRadius: 12,
                        offset: Offset(0, 4),
                      ),
                    ],
                    border: Border.all(
                      color: Theme.of(context).colorScheme.outlineVariant,
                    ),
                  ),
                  child: Row(
                    children: [
                      CircleAvatar(
                        radius: 18,
                        child: Text(
                          _banner!.title.isNotEmpty
                              ? _banner!.title[0].toUpperCase()
                              : '?',
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text(
                              _banner!.title,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: Theme.of(context).textTheme.titleSmall
                                  ?.copyWith(fontWeight: FontWeight.w700),
                            ),
                            if (_banner!.preview.isNotEmpty)
                              Text(
                                _banner!.preview,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: Theme.of(context).textTheme.bodySmall,
                              ),
                          ],
                        ),
                      ),
                      IconButton(
                        icon: const Icon(Icons.close_rounded, size: 18),
                        onPressed: _dismissBanner,
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
      ],
    );
  }

  StreamSubscription<RealtimeEvent>? _realtimeSubscription;

  void _listenToRealtime() {
    _realtimeSubscription ??=
        ref.read(messagingRealtimeProvider).events.listen(_onRealtimeEvent);
  }

  void _onRealtimeEvent(RealtimeEvent event) {
    if (!mounted) return;
    if (event is! RealtimeMessageNew) return;
    final message = event.message;
    final currentUserId = ref.read(authControllerProvider).user?.id;
    if (currentUserId != null && message.sender.id == currentUserId) return;

    final router = ref.read(appRouterProvider);
    final currentPath = router.routerDelegate.currentConfiguration.uri.path;
    final conversationId = event.conversationId;
    if (currentPath == '/chats/$conversationId' ||
        currentPath == '/groups/$conversationId') {
      return;
    }

    final group = _findGroup(conversationId);
    final isGroup = group != null;
    final title = isGroup
        ? group.title
        : (message.sender.displayName.isNotEmpty
            ? message.sender.displayName
            : message.sender.username);
    final preview = message.deleted
        ? 'Message deleted'
        : (message.body ?? '');

    _showBanner(
      _MessageBanner(
        conversationId: conversationId,
        isGroup: isGroup,
        title: title,
        preview: preview,
      ),
    );
  }

  Group? _findGroup(String conversationId) {
    try {
      final groups = ref.read(groupListControllerProvider).groups;
      for (final group in groups) {
        if (group.id == conversationId) return group;
      }
    } catch (_) {
      // Group list may not be loaded yet.
    }
    return null;
  }
}

class _MessageBanner {
  const _MessageBanner({
    required this.conversationId,
    required this.isGroup,
    required this.title,
    required this.preview,
  });

  final String conversationId;
  final bool isGroup;
  final String title;
  final String preview;
}
