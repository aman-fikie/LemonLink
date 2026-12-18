import 'package:material_ui/material_ui.dart';

@immutable
class FeedAuthor {
  const FeedAuthor({
    required this.id,
    required this.username,
    required this.displayName,
    this.avatarUrl,
  });

  final String id;
  final String username;
  final String displayName;
  final String? avatarUrl;

  factory FeedAuthor.fromJson(Map<String, dynamic> json) {
    return FeedAuthor(
      id: json['id'] as String,
      username: (json['username'] as String?) ?? '',
      displayName: (json['displayName'] as String?) ?? '',
      avatarUrl: json['avatarUrl'] as String?,
    );
  }
}

@immutable
class FeedPost {
  const FeedPost({
    required this.id,
    required this.author,
    required this.body,
    required this.visibility,
    required this.createdAt,
    required this.updatedAt,
    this.mediaUrl,
  });

  final String id;
  final FeedAuthor author;
  final String body;
  final String? mediaUrl;
  final String visibility;
  final String createdAt;
  final String updatedAt;

  bool get isPublic => visibility == 'public';

  factory FeedPost.fromJson(Map<String, dynamic> json) {
    return FeedPost(
      id: json['id'] as String,
      author: FeedAuthor.fromJson(json['author'] as Map<String, dynamic>),
      body: (json['body'] as String?) ?? '',
      mediaUrl: json['mediaUrl'] as String?,
      visibility: (json['visibility'] as String?) ?? 'public',
      createdAt: (json['createdAt'] as String?) ?? '',
      updatedAt: (json['updatedAt'] as String?) ?? '',
    );
  }
}

@immutable
class FeedPage {
  const FeedPage({required this.items, this.nextCursor});

  final List<FeedPost> items;
  final String? nextCursor;

  factory FeedPage.fromJson(Map<String, dynamic> json) {
    final rawItems = json['items'];
    return FeedPage(
      items: rawItems is List
          ? rawItems
              .whereType<Map<String, dynamic>>()
              .map(FeedPost.fromJson)
              .toList()
          : const [],
      nextCursor: json['nextCursor'] as String?,
    );
  }
}