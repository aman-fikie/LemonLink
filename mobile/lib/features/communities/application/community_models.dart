/// A member of a community as returned by the Communities API.
class CommunityMember {
  const CommunityMember({
    required this.id,
    required this.username,
    required this.displayName,
    this.avatarUrl,
    required this.role,
    required this.joinedAt,
  });

  factory CommunityMember.fromJson(Map<String, dynamic> json) {
    return CommunityMember(
      id: (json['id'] ?? '') as String,
      username: (json['username'] ?? '') as String,
      displayName: (json['displayName'] ?? '') as String,
      avatarUrl: json['avatarUrl'] as String?,
      role: (json['role'] ?? 'member') as String,
      joinedAt: (json['joinedAt'] ?? '') as String,
    );
  }

  final String id;
  final String username;
  final String displayName;
  final String? avatarUrl;
  final String role;
  final String joinedAt;

  bool get isOwner => role == 'owner';
  bool get isAdmin => role == 'admin';
}

/// One community with the signed-in user's membership state.
class Community {
  const Community({
    required this.id,
    required this.name,
    required this.description,
    required this.category,
    this.avatarUrl,
    required this.ownerId,
    required this.memberCount,
    this.myRole,
    this.myRequestStatus,
    this.members,
    this.pendingRequestCount,
    required this.createdAt,
    required this.updatedAt,
  });

  factory Community.fromJson(Map<String, dynamic> json) {
    final rawMembers = json['members'];
    return Community(
      id: (json['id'] ?? '') as String,
      name: (json['name'] ?? '') as String,
      description: (json['description'] ?? '') as String,
      category: (json['category'] ?? '') as String,
      avatarUrl: json['avatarUrl'] as String?,
      ownerId: (json['ownerId'] ?? '') as String,
      memberCount: (json['memberCount'] as num?)?.toInt() ?? 0,
      myRole: json['myRole'] as String?,
      myRequestStatus: json['myRequestStatus'] as String?,
      members: rawMembers is List
          ? rawMembers
              .whereType<Map<String, dynamic>>()
              .map(CommunityMember.fromJson)
              .toList()
          : null,
      pendingRequestCount: (json['pendingRequestCount'] as num?)?.toInt(),
      createdAt: (json['createdAt'] ?? '') as String,
      updatedAt: (json['updatedAt'] ?? '') as String,
    );
  }

  final String id;
  final String name;
  final String description;
  final String category;
  final String? avatarUrl;
  final String ownerId;
  final int memberCount;
  final String? myRole;
  final String? myRequestStatus;
  final List<CommunityMember>? members;
  final int? pendingRequestCount;
  final String createdAt;
  final String updatedAt;

  bool get isMember =>
      myRole == 'owner' || myRole == 'admin' || myRole == 'member';
  bool get isOwner => myRole == 'owner';
  bool get canManage => myRole == 'owner' || myRole == 'admin';
  bool get hasPendingRequest => myRequestStatus == 'pending';
  bool get wasRejected => myRequestStatus == 'rejected';
}

class CommunityPage {
  const CommunityPage({required this.items, this.nextCursor});

  factory CommunityPage.fromJson(Map<String, dynamic> json) {
    final rawItems = (json['items'] ?? const <dynamic>[]) as List<dynamic>;
    return CommunityPage(
      items: rawItems
          .whereType<Map<String, dynamic>>()
          .map(Community.fromJson)
          .toList(),
      nextCursor: json['nextCursor'] as String?,
    );
  }

  final List<Community> items;
  final String? nextCursor;
}

class CommunityRequestUser {
  const CommunityRequestUser({
    required this.id,
    required this.username,
    required this.displayName,
    this.avatarUrl,
  });

  factory CommunityRequestUser.fromJson(Map<String, dynamic> json) {
    return CommunityRequestUser(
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

class CommunityJoinRequest {
  const CommunityJoinRequest({
    required this.id,
    required this.communityId,
    required this.user,
    required this.status,
    required this.createdAt,
    this.reviewedAt,
    this.reviewedBy,
  });

  factory CommunityJoinRequest.fromJson(Map<String, dynamic> json) {
    return CommunityJoinRequest(
      id: (json['id'] ?? '') as String,
      communityId: (json['communityId'] ?? '') as String,
      user: CommunityRequestUser.fromJson(
        (json['user'] ?? const <String, dynamic>{}) as Map<String, dynamic>,
      ),
      status: (json['status'] ?? 'pending') as String,
      createdAt: (json['createdAt'] ?? '') as String,
      reviewedAt: json['reviewedAt'] as String?,
      reviewedBy: json['reviewedBy'] as String?,
    );
  }

  final String id;
  final String communityId;
  final CommunityRequestUser user;
  final String status;
  final String createdAt;
  final String? reviewedAt;
  final String? reviewedBy;
}
