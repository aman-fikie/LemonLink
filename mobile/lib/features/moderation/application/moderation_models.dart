import 'package:flutter/foundation.dart';

enum ReportTargetType {
  user('user', 'User'),
  post('post', 'Post'),
  story('story', 'Story'),
  message('message', 'Message'),
  community('community', 'Community');

  const ReportTargetType(this.wire, this.label);
  final String wire;
  final String label;

  static ReportTargetType fromWire(String? value) {
    return ReportTargetType.values.firstWhere(
      (item) => item.wire == value,
      orElse: () => ReportTargetType.user,
    );
  }
}

enum ReportReason {
  harassment('harassment'),
  spam('spam'),
  impersonation('impersonation'),
  other('other');

  const ReportReason(this.wire);
  final String wire;

  static ReportReason fromWire(String? value) {
    return ReportReason.values.firstWhere(
      (item) => item.wire == value,
      orElse: () => ReportReason.other,
    );
  }
}

enum ReportStatus {
  open('open'),
  reviewing('reviewing'),
  resolved('resolved'),
  dismissed('dismissed');

  const ReportStatus(this.wire);
  final String wire;

  static ReportStatus fromWire(String? value) {
    return ReportStatus.values.firstWhere(
      (item) => item.wire == value,
      orElse: () => ReportStatus.open,
    );
  }

  bool get isClosed => this == resolved || this == dismissed;
}

enum ModerationAction {
  none('none'),
  removeContent('remove_content'),
  suspendUser('suspend_user');

  const ModerationAction(this.wire);
  final String wire;
}

@immutable
class ModerationUser {
  const ModerationUser({
    required this.id,
    required this.username,
    required this.displayName,
    this.avatarUrl,
  });

  factory ModerationUser.fromJson(Map<String, dynamic> json) {
    return ModerationUser(
      id: (json['id'] ?? '') as String,
      username: (json['username'] ?? '') as String,
      displayName: (json['displayName'] ?? '') as String,
      avatarUrl: json['avatarUrl'] as String?,
    );
  }

  final String id;
  final String username;
  final String displayName;
  final String? avatarUrl;
}

@immutable
class BlockedUser {
  const BlockedUser({
    required this.id,
    required this.username,
    required this.displayName,
    this.avatarUrl,
    this.blockedAt,
  });

  factory BlockedUser.fromJson(Map<String, dynamic> json) {
    return BlockedUser(
      id: (json['id'] ?? '') as String,
      username: (json['username'] ?? '') as String,
      displayName: (json['displayName'] ?? '') as String,
      avatarUrl: json['avatarUrl'] as String?,
      blockedAt: json['blockedAt'] as String?,
    );
  }

  final String id;
  final String username;
  final String displayName;
  final String? avatarUrl;
  final String? blockedAt;
}

@immutable
class BlockedUserPage {
  const BlockedUserPage({required this.items, this.nextCursor});

  factory BlockedUserPage.fromJson(Map<String, dynamic> json) {
    final raw = json['items'];
    return BlockedUserPage(
      items: raw is List
          ? raw
              .whereType<Map<String, dynamic>>()
              .map(BlockedUser.fromJson)
              .toList()
          : const [],
      nextCursor: json['nextCursor'] as String?,
    );
  }

  final List<BlockedUser> items;
  final String? nextCursor;
}

@immutable
class ModerationHistoryItem {
  const ModerationHistoryItem({
    required this.id,
    required this.action,
    this.moderator,
    this.targetType,
    this.targetId,
    this.fromStatus,
    this.toStatus,
    this.details = const {},
    required this.createdAt,
  });

  factory ModerationHistoryItem.fromJson(Map<String, dynamic> json) {
    final moderator = json['moderator'];
    return ModerationHistoryItem(
      id: (json['id'] ?? '') as String,
      action: (json['action'] ?? '') as String,
      moderator: moderator is Map<String, dynamic>
          ? ModerationUser.fromJson(moderator)
          : null,
      targetType: json['targetType'] == null
          ? null
          : ReportTargetType.fromWire(json['targetType'] as String?),
      targetId: json['targetId'] as String?,
      fromStatus: json['fromStatus'] == null
          ? null
          : ReportStatus.fromWire(json['fromStatus'] as String?),
      toStatus: json['toStatus'] == null
          ? null
          : ReportStatus.fromWire(json['toStatus'] as String?),
      details: json['details'] is Map<String, dynamic>
          ? json['details'] as Map<String, dynamic>
          : const {},
      createdAt: (json['createdAt'] ?? '') as String,
    );
  }

  final String id;
  final String action;
  final ModerationUser? moderator;
  final ReportTargetType? targetType;
  final String? targetId;
  final ReportStatus? fromStatus;
  final ReportStatus? toStatus;
  final Map<String, dynamic> details;
  final String createdAt;
}

@immutable
class ModerationReport {
  const ModerationReport({
    required this.id,
    required this.reporter,
    required this.targetType,
    required this.targetId,
    required this.reason,
    this.details,
    required this.status,
    this.reviewedBy,
    this.reviewedAt,
    required this.createdAt,
    this.history = const [],
  });

  factory ModerationReport.fromJson(Map<String, dynamic> json) {
    final rawHistory = json['history'];
    return ModerationReport(
      id: (json['id'] ?? '') as String,
      reporter: ModerationUser.fromJson(
        (json['reporter'] ?? const <String, dynamic>{}) as Map<String, dynamic>,
      ),
      targetType: ReportTargetType.fromWire(json['targetType'] as String?),
      targetId: (json['targetId'] ?? '') as String,
      reason: ReportReason.fromWire(json['reason'] as String?),
      details: json['details'] as String?,
      status: ReportStatus.fromWire(json['status'] as String?),
      reviewedBy: json['reviewedBy'] as String?,
      reviewedAt: json['reviewedAt'] as String?,
      createdAt: (json['createdAt'] ?? '') as String,
      history: rawHistory is List
          ? rawHistory
              .whereType<Map<String, dynamic>>()
              .map(ModerationHistoryItem.fromJson)
              .toList()
          : const [],
    );
  }

  final String id;
  final ModerationUser reporter;
  final ReportTargetType targetType;
  final String targetId;
  final ReportReason reason;
  final String? details;
  final ReportStatus status;
  final String? reviewedBy;
  final String? reviewedAt;
  final String createdAt;
  final List<ModerationHistoryItem> history;
}

@immutable
class ModerationReportPage {
  const ModerationReportPage({required this.items, this.nextCursor});

  factory ModerationReportPage.fromJson(Map<String, dynamic> json) {
    final raw = json['items'];
    return ModerationReportPage(
      items: raw is List
          ? raw
              .whereType<Map<String, dynamic>>()
              .map(ModerationReport.fromJson)
              .toList()
          : const [],
      nextCursor: json['nextCursor'] as String?,
    );
  }

  final List<ModerationReport> items;
  final String? nextCursor;
}
