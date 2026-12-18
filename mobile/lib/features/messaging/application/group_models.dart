import 'package:material_ui/material_ui.dart';

import 'messaging_models.dart';

/// One active member of a group (FR-35).
@immutable
class GroupMember {
  const GroupMember({
    required this.id,
    required this.username,
    required this.displayName,
    required this.role,
    required this.joinedAt,
    this.avatarUrl,
  });

  final String id;
  final String username;
  final String displayName;
  final String? avatarUrl;

  /// `owner`, `admin`, or `member`.
  final String role;
  final String joinedAt;

  bool get isOwner => role == 'owner';
  bool get isAdmin => role == 'admin';
  bool get canManageMembers => role == 'owner' || role == 'admin';

  factory GroupMember.fromJson(Map<String, dynamic> json) {
    return GroupMember(
      id: json['id'] as String,
      username: (json['username'] as String?) ?? '',
      displayName: (json['displayName'] as String?) ?? '',
      avatarUrl: json['avatarUrl'] as String?,
      role: (json['role'] as String?) ?? 'member',
      joinedAt: (json['joinedAt'] as String?) ?? '',
    );
  }
}

/// A group conversation with the signed-in user's role and summary.
@immutable
class Group {
  const Group({
    required this.id,
    required this.title,
    required this.createdBy,
    required this.myRole,
    required this.memberCount,
    required this.createdAt,
    required this.updatedAt,
    this.avatarUrl,
    this.members,
    this.lastMessage,
    this.unreadCount = 0,
  });

  final String id;
  final String title;
  final String? avatarUrl;
  final String createdBy;

  /// The signed-in user's role in this group.
  final String myRole;
  final int memberCount;

  /// Active members. Present on group details, null on list items.
  final List<GroupMember>? members;
  final ConversationLastMessage? lastMessage;
  final int unreadCount;
  final String createdAt;
  final String updatedAt;

  bool get canManageMembers => myRole == 'owner' || myRole == 'admin';
  bool get isOwner => myRole == 'owner';

  Group copyWith({
    String? title,
    String? avatarUrl,
    bool clearAvatar = false,
    String? myRole,
    int? memberCount,
    List<GroupMember>? members,
    ConversationLastMessage? lastMessage,
    bool clearLastMessage = false,
    int? unreadCount,
    String? updatedAt,
  }) {
    return Group(
      id: id,
      title: title ?? this.title,
      avatarUrl: clearAvatar ? null : (avatarUrl ?? this.avatarUrl),
      createdBy: createdBy,
      myRole: myRole ?? this.myRole,
      memberCount: memberCount ?? this.memberCount,
      members: members ?? this.members,
      lastMessage: clearLastMessage ? null : (lastMessage ?? this.lastMessage),
      unreadCount: unreadCount ?? this.unreadCount,
      createdAt: createdAt,
      updatedAt: updatedAt ?? this.updatedAt,
    );
  }

  factory Group.fromJson(Map<String, dynamic> json) {
    final rawLast = json['lastMessage'];
    final rawMembers = json['members'];
    return Group(
      id: json['id'] as String,
      title: (json['title'] as String?) ?? '',
      avatarUrl: json['avatarUrl'] as String?,
      createdBy: (json['createdBy'] as String?) ?? '',
      myRole: (json['myRole'] as String?) ?? 'member',
      memberCount: (json['memberCount'] as num?)?.toInt() ?? 0,
      members: rawMembers is List
          ? rawMembers
              .whereType<Map<String, dynamic>>()
              .map(GroupMember.fromJson)
              .toList()
          : null,
      lastMessage: rawLast is Map<String, dynamic>
          ? ConversationLastMessage.fromJson(rawLast)
          : null,
      unreadCount: (json['unreadCount'] as num?)?.toInt() ?? 0,
      createdAt: (json['createdAt'] as String?) ?? '',
      updatedAt: (json['updatedAt'] as String?) ?? '',
    );
  }
}

@immutable
class GroupPage {
  const GroupPage({required this.items, this.nextCursor});

  final List<Group> items;
  final String? nextCursor;

  factory GroupPage.fromJson(Map<String, dynamic> json) {
    final rawItems = json['items'];
    return GroupPage(
      items: rawItems is List
          ? rawItems
              .whereType<Map<String, dynamic>>()
              .map(Group.fromJson)
              .toList()
          : const [],
      nextCursor: json['nextCursor'] as String?,
    );
  }
}
