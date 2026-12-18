import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../auth/application/auth_controller.dart';
import 'feed_api.dart';
import 'feed_models.dart';

final feedApiProvider = Provider<FeedApi>((ref) => HttpFeedApi());

/// One post loaded by id for the post details and edit screens.
final postDetailsProvider =
    FutureProvider.autoDispose.family<FeedPost, String>((ref, postId) async {
  final auth = ref.watch(authControllerProvider.notifier);
  final api = ref.watch(feedApiProvider);
  return auth.withAccessToken((token) => api.getPost(token, postId));
});

final feedControllerProvider =
    StateNotifierProvider.autoDispose<FeedController, FeedState>((ref) {
  return FeedController(
    ref.watch(feedApiProvider),
    ref.watch(authControllerProvider.notifier),
  );
});

enum FeedStatus { initial, loading, success, error }

@immutable
class FeedState {
  const FeedState({
    this.status = FeedStatus.initial,
    this.posts = const [],
    this.nextCursor,
    this.error,
    this.creating = false,
    this.deletingIds = const {},
  });

  final FeedStatus status;
  final List<FeedPost> posts;
  final String? nextCursor;
  final Object? error;
  final bool creating;
  final Set<String> deletingIds;

  bool isDeleting(String id) => deletingIds.contains(id);

  FeedState copyWith({
    FeedStatus? status,
    List<FeedPost>? posts,
    String? nextCursor,
    bool setNextCursor = false,
    Object? error,
    bool clearError = false,
    bool? creating,
    Set<String>? deletingIds,
  }) {
    return FeedState(
      status: status ?? this.status,
      posts: posts ?? this.posts,
      nextCursor: setNextCursor ? nextCursor : this.nextCursor,
      error: clearError ? null : (error ?? this.error),
      creating: creating ?? this.creating,
      deletingIds: deletingIds ?? this.deletingIds,
    );
  }
}

class FeedController extends StateNotifier<FeedState> {
  FeedController(this._api, this._auth) : super(const FeedState());

  final FeedApi _api;
  final AuthController _auth;

  Future<void> load({bool silent = false}) async {
    if (!silent) {
      state = state.copyWith(status: FeedStatus.loading, clearError: true);
    }
    try {
      final page = await _auth.withAccessToken(
        (token) => _api.getFeed(token, limit: 20),
      );
      if (!mounted) return;
      state = state.copyWith(
        status: FeedStatus.success,
        posts: page.items,
        nextCursor: page.nextCursor,
        setNextCursor: true,
        clearError: true,
      );
    } catch (error) {
      if (!mounted) return;
      if (!silent || state.status != FeedStatus.success) {
        state = state.copyWith(status: FeedStatus.error, error: error);
      }
    }
  }

  Future<void> loadMore() async {
    final cursor = state.nextCursor;
    if (cursor == null || state.status != FeedStatus.success) return;
    try {
      final page = await _auth.withAccessToken(
        (token) => _api.getFeed(token, limit: 20, cursor: cursor),
      );
      if (!mounted) return;
      final existing = state.posts.map((p) => p.id).toSet();
      final more = page.items.where((p) => !existing.contains(p.id)).toList();
      state = state.copyWith(
        posts: [...state.posts, ...more],
        nextCursor: page.nextCursor,
        setNextCursor: true,
      );
    } catch (_) {
      // Ignore pagination errors.
    }
  }

  Future<Object?> createPost({
    required String body,
    String? mediaUrl,
    required String visibility,
  }) async {
    state = state.copyWith(creating: true);
    try {
      final post = await _auth.withAccessToken(
        (token) => _api.createPost(
          token,
          body: body,
          mediaUrl: mediaUrl,
          visibility: visibility,
        ),
      );
      if (!mounted) return null;
      state = state.copyWith(
        creating: false,
        posts: [post, ...state.posts],
      );
      return null;
    } catch (error) {
      if (mounted) {
        state = state.copyWith(creating: false);
      }
      return error;
    }
  }

  /// Remove a post from the loaded feed after it was deleted elsewhere.
  void removePostLocally(String postId) {
    if (!mounted) return;
    if (state.posts.any((post) => post.id == postId)) {
      state = state.copyWith(
        posts: state.posts.where((post) => post.id != postId).toList(),
      );
    }
  }

  Future<Object?> deletePost(String postId) async {
    if (state.deletingIds.contains(postId)) return null;
    state = state.copyWith(deletingIds: {...state.deletingIds, postId});
    try {
      await _auth.withAccessToken((token) => _api.deletePost(token, postId));
      if (!mounted) return null;
      state = state.copyWith(
        posts: state.posts.where((p) => p.id != postId).toList(),
        deletingIds: {...state.deletingIds}..remove(postId),
      );
      return null;
    } catch (error) {
      if (mounted) {
        state = state.copyWith(
          deletingIds: {...state.deletingIds}..remove(postId),
        );
      }
      return error;
    }
  }
}