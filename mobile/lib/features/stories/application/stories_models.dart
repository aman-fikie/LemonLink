/// A story author as returned by the Stories API.
class StoryAuthor {
  const StoryAuthor({
    required this.id,
    required this.username,
    required this.displayName,
    this.avatarUrl,
  });

  factory StoryAuthor.fromJson(Map<String, dynamic> json) {
    return StoryAuthor(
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

/// One 24-hour story.
class Story {
  const Story({
    required this.id,
    required this.author,
    this.caption,
    this.mediaUrl,
    required this.visibility,
    required this.createdAt,
    required this.expiresAt,
  });

  factory Story.fromJson(Map<String, dynamic> json) {
    return Story(
      id: (json['id'] ?? '') as String,
      author: StoryAuthor.fromJson(
        (json['author'] ?? const <String, dynamic>{}) as Map<String, dynamic>,
      ),
      caption: json['caption'] as String?,
      mediaUrl: json['mediaUrl'] as String?,
      visibility: (json['visibility'] ?? 'public') as String,
      createdAt: (json['createdAt'] ?? '') as String,
      expiresAt: (json['expiresAt'] ?? '') as String,
    );
  }

  final String id;
  final StoryAuthor author;
  final String? caption;
  final String? mediaUrl;
  final String visibility;
  final String createdAt;
  final String expiresAt;

  bool get isPublic => visibility == 'public';

  bool isOwnedBy(String userId) => author.id == userId;
}

/// All active stories of one author, newest first.
class StoryGroup {
  const StoryGroup({required this.author, required this.stories});

  factory StoryGroup.fromJson(Map<String, dynamic> json) {
    final rawStories = (json['stories'] ?? const <dynamic>[]) as List<dynamic>;
    return StoryGroup(
      author: StoryAuthor.fromJson(
        (json['author'] ?? const <String, dynamic>{}) as Map<String, dynamic>,
      ),
      stories: rawStories
          .whereType<Map<String, dynamic>>()
          .map(Story.fromJson)
          .toList(),
    );
  }

  final StoryAuthor author;
  final List<Story> stories;
}

/// The viewer's visible stories grouped by author, own group first.
class StoryFeed {
  const StoryFeed({required this.groups});

  factory StoryFeed.fromJson(Map<String, dynamic> json) {
    final rawGroups = (json['groups'] ?? const <dynamic>[]) as List<dynamic>;
    return StoryFeed(
      groups: rawGroups
          .whereType<Map<String, dynamic>>()
          .map(StoryGroup.fromJson)
          .toList(),
    );
  }

  final List<StoryGroup> groups;
}
