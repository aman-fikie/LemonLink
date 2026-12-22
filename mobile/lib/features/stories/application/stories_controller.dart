import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../auth/application/auth_controller.dart';
import 'stories_api.dart';
import 'stories_models.dart';

final storiesApiProvider = Provider<StoriesApi>((ref) => HttpStoriesApi());

final storiesControllerProvider =
    StateNotifierProvider.autoDispose<StoriesController, StoriesState>((ref) {
  return StoriesController(
    ref.watch(storiesApiProvider),
    ref.watch(authControllerProvider.notifier),
  );
});

enum StoriesStatus { initial, loading, success, error }

@immutable
class StoriesState {
  const StoriesState({
    this.status = StoriesStatus.initial,
    this.groups = const [],
    this.error,
    this.creating = false,
    this.deletingIds = const {},
    this.ownStoryHighlighted = false,
  });

  final StoriesStatus status;
  final List<StoryGroup> groups;
  final Object? error;
  final bool creating;
  final Set<String> deletingIds;
  final bool ownStoryHighlighted;

  bool isDeleting(String storyId) => deletingIds.contains(storyId);

  StoryGroup? groupForUser(String userId) {
    for (final group in groups) {
      if (group.author.id == userId) {
        return group;
      }
    }
    return null;
  }

  int totalStories() =>
      groups.fold<int>(0, (total, group) => total + group.stories.length);

  StoriesState copyWith({
    StoriesStatus? status,
    List<StoryGroup>? groups,
    Object? error,
    bool clearError = false,
    bool? creating,
    Set<String>? deletingIds,
    bool? ownStoryHighlighted,
  }) {
    return StoriesState(
      status: status ?? this.status,
      groups: groups ?? this.groups,
      error: clearError ? null : (error ?? this.error),
      creating: creating ?? this.creating,
      deletingIds: deletingIds ?? this.deletingIds,
      ownStoryHighlighted: ownStoryHighlighted ?? this.ownStoryHighlighted,
    );
  }
}

class StoriesController extends StateNotifier<StoriesState> {
  StoriesController(this._api, this._auth) : super(const StoriesState());

  static const Duration ownStoryHighlightDuration = Duration(seconds: 3);

  final StoriesApi _api;
  final AuthController _auth;
  Timer? _ownStoryHighlightTimer;

  @override
  void dispose() {
    _ownStoryHighlightTimer?.cancel();
    super.dispose();
  }

  Future<void> load({bool silent = false}) async {
    if (!silent) {
      state = state.copyWith(status: StoriesStatus.loading, clearError: true);
    }
    try {
      final feed = await _auth.withAccessToken(_api.getStories);
      if (!mounted) return;
      state = state.copyWith(
        status: StoriesStatus.success,
        groups: feed.groups,
        clearError: true,
      );
    } catch (error) {
      if (!mounted) return;
      if (!silent || state.status != StoriesStatus.success) {
        state = state.copyWith(status: StoriesStatus.error, error: error);
      }
    }
  }

  Future<Object?> createStory({
    String caption = '',
    String? mediaUrl,
    required String visibility,
  }) async {
    state = state.copyWith(creating: true);
    try {
      final created = await _auth.withAccessToken(
        (token) => _api.createStory(
          token,
          caption: caption,
          mediaUrl: mediaUrl,
          visibility: visibility,
        ),
      );
      if (!mounted) return null;
      state = state.copyWith(creating: false);
      _applyCreatedStory(created);
      _highlightOwnStory();
      await load(silent: true);
      return null;
    } catch (error) {
      if (mounted) {
        state = state.copyWith(creating: false);
      }
      return error;
    }
  }

  void _applyCreatedStory(Story created) {
    final groups = [...state.groups];
    final index =
        groups.indexWhere((group) => group.author.id == created.author.id);
    if (index == -1) {
      groups.insert(0, StoryGroup(author: created.author, stories: [created]));
    } else {
      final existing = groups[index];
      groups[index] = StoryGroup(
        author: existing.author,
        stories: [
          created,
          ...existing.stories.where((story) => story.id != created.id),
        ],
      );
    }
    state = state.copyWith(groups: groups);
  }

  void _highlightOwnStory() {
    _ownStoryHighlightTimer?.cancel();
    state = state.copyWith(ownStoryHighlighted: true);
    _ownStoryHighlightTimer = Timer(ownStoryHighlightDuration, () {
      if (mounted) {
        state = state.copyWith(ownStoryHighlighted: false);
      }
    });
  }

  Future<Object?> deleteStory(String storyId) async {
    if (state.deletingIds.contains(storyId)) return null;
    state = state.copyWith(deletingIds: {...state.deletingIds, storyId});
    try {
      await _auth.withAccessToken((token) => _api.deleteStory(token, storyId));
      if (!mounted) return null;
      final nextGroups = <StoryGroup>[];
      for (final group in state.groups) {
        final remaining =
            group.stories.where((story) => story.id != storyId).toList();
        if (remaining.isNotEmpty) {
          nextGroups.add(
            StoryGroup(author: group.author, stories: remaining),
          );
        }
      }
      state = state.copyWith(
        groups: nextGroups,
        deletingIds: {...state.deletingIds}..remove(storyId),
      );
      return null;
    } catch (error) {
      if (mounted) {
        state = state.copyWith(
          deletingIds: {...state.deletingIds}..remove(storyId),
        );
      }
      return error;
    }
  }
}
