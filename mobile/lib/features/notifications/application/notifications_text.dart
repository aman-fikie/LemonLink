import 'package:material_ui/material_ui.dart';

import '../../../l10n/generated/app_localizations.dart';
import '../../auth/application/auth_api.dart';
import '../../auth/application/auth_models.dart';
import '../../auth/validation/auth_error_messages.dart';
import 'notifications_models.dart';

/// Localized sentence for one notification, built from type and ids only.
String notificationMessage(
  AppLocalizations l10n,
  AppNotification notification,
) {
  final name = notification.actor?.displayName.isNotEmpty == true
      ? notification.actor!.displayName
      : l10n.notificationsSomeone;
  return switch (notification.type) {
    'exchange_requested' => l10n.notificationExchangeRequested(name),
    'exchange_accepted' => l10n.notificationExchangeAccepted(name),
    'exchange_declined' => l10n.notificationExchangeDeclined(name),
    'exchange_cancelled' => l10n.notificationExchangeCancelled(name),
    'message_received' => l10n.notificationMessageReceived(name),
    'group_added' => l10n.notificationGroupAdded(name),
    'group_removed' => l10n.notificationGroupRemoved(name),
    'missed_call' => l10n.notificationMissedCall(name),
    'post_created' => l10n.notificationPostCreated(name),
    'story_created' => l10n.notificationStoryCreated(name),
    'community_requested' => l10n.notificationCommunityRequested(name),
    'community_approved' => l10n.notificationCommunityApproved(name),
    'community_rejected' => l10n.notificationCommunityRejected(name),
    _ => l10n.notificationGeneric,
  };
}

/// Localized error for a notification or device request.
String notificationErrorMessage(AppLocalizations l10n, Object? error) {
  if (error is AuthApiException) {
    switch (error.code) {
      case 'NOTIFICATION_NOT_FOUND':
        return l10n.errorNotificationNotFound;
      case 'DEVICE_NOT_FOUND':
        return l10n.errorDeviceNotFound;
      case 'USER_NOT_FOUND':
        return l10n.errorUserNotFound;
    }
    return authErrorMessage(l10n, error.error);
  }
  return authErrorMessage(l10n, AuthError.unknown);
}

/// Target route for a notification, or null when there is no screen to open.
String? notificationRoute(AppNotification notification) {
  final entityId = notification.entityId;
  switch (notification.type) {
    case 'exchange_requested':
    case 'exchange_accepted':
    case 'exchange_declined':
    case 'exchange_cancelled':
      return '/exchange';
    case 'message_received':
      if (entityId == null) return null;
      return notification.conversationType == 'group'
          ? '/groups/${Uri.encodeComponent(entityId)}'
          : '/chats/${Uri.encodeComponent(entityId)}';
    case 'group_added':
      return entityId == null
          ? null
          : '/groups/${Uri.encodeComponent(entityId)}';
    case 'group_removed':
    case 'missed_call':
      return '/home';
    case 'post_created':
      return entityId == null
          ? null
          : '/posts/${Uri.encodeComponent(entityId)}';
    case 'story_created':
      final authorId = notification.authorId ?? notification.actor?.id;
      return authorId == null
          ? null
          : '/stories/${Uri.encodeComponent(authorId)}';
    case 'community_requested':
    case 'community_approved':
    case 'community_rejected':
      return entityId == null
          ? null
          : '/communities/${Uri.encodeComponent(entityId)}';
    default:
      return null;
  }
}

IconData notificationIcon(String type) {
  return switch (type) {
    'exchange_requested' ||
    'exchange_accepted' ||
    'exchange_declined' ||
    'exchange_cancelled' =>
      Icons.eco_rounded,
    'message_received' => Icons.chat_bubble_outline_rounded,
    'group_added' || 'group_removed' => Icons.groups_2_outlined,
    'missed_call' => Icons.phone_missed_rounded,
    'post_created' => Icons.article_outlined,
    'story_created' => Icons.auto_awesome_outlined,
    'community_requested' ||
    'community_approved' ||
    'community_rejected' =>
      Icons.diversity_3_outlined,
    _ => Icons.notifications_none_rounded,
  };
}

String notificationTimeLabel(
  BuildContext context,
  String createdAt,
) {
  final parsed = DateTime.tryParse(createdAt)?.toLocal();
  if (parsed == null) return '';
  final localizations = MaterialLocalizations.of(context);
  final date = localizations.formatMediumDate(parsed);
  final time = localizations.formatTimeOfDay(
    TimeOfDay.fromDateTime(parsed),
    alwaysUse24HourFormat: MediaQuery.alwaysUse24HourFormatOf(context),
  );
  return '$date · $time';
}
