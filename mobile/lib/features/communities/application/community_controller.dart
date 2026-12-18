import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../auth/application/auth_controller.dart';
import 'community_api.dart';
import 'community_models.dart';

/// REST client for communities. Override in tests.
final communitiesApiProvider = Provider<CommunitiesApi>(
  (ref) => HttpCommunitiesApi(),
);

final communityListControllerProvider = StateNotifierProvider.autoDispose<
    CommunityListController, CommunityListState>((ref) {
  return CommunityListController(
    ref.watch(communitiesApiProvider),
    ref.watch(authControllerProvider.notifier),
  );
});

enum CommunityListStatus { initial, loading, success, error }

@immutable
class CommunityListState {
  const CommunityListState({
    this.status = CommunityListStatus.initial,
    this.communities = const [],
    this.query = '',
    this.nextCursor,
    this.loadingMore = false,
    this.error,
  });

  final CommunityListStatus status;
  final List<Community> communities;
  final String query;
  final String? nextCursor;
  final bool loadingMore;
  final Object? error;

  CommunityListState copyWith({
    CommunityListStatus? status,
    List<Community>? communities,
    String? query,
    String? nextCursor,
    bool setNextCursor = false,
    bool? loadingMore,
    Object? error,
    bool clearError = false,
  }) {
    return CommunityListState(
      status: status ?? this.status,
      communities: communities ?? this.communities,
      query: query ?? this.query,
      nextCursor: setNextCursor ? nextCursor : this.nextCursor,
      loadingMore: loadingMore ?? this.loadingMore,
      error: clearError ? null : (error ?? this.error),
    );
  }
}

class CommunityListController extends StateNotifier<CommunityListState> {
  CommunityListController(this._api, this._auth)
      : super(const CommunityListState());

  final CommunitiesApi _api;
  final AuthController _auth;

  Future<void> load({bool silent = false}) async {
    if (!silent) {
      state = state.copyWith(
        status: CommunityListStatus.loading,
        clearError: true,
      );
    }
    try {
      final page = await _auth.withAccessToken(
        (token) => _api.getCommunities(
          token,
          query: state.query,
          limit: 20,
        ),
      );
      if (!mounted) {
        return;
      }
      state = state.copyWith(
        status: CommunityListStatus.success,
        communities: page.items,
        nextCursor: page.nextCursor,
        setNextCursor: true,
        clearError: true,
      );
    } catch (error) {
      if (!mounted) {
        return;
      }
      if (!silent || state.status != CommunityListStatus.success) {
        state = state.copyWith(
          status: CommunityListStatus.error,
          error: error,
        );
      }
    }
  }

  Future<void> search(String query) async {
    state = state.copyWith(query: query.trim());
    await load();
  }

  Future<void> loadMore() async {
    final cursor = state.nextCursor;
    if (state.loadingMore ||
        cursor == null ||
        state.status != CommunityListStatus.success) {
      return;
    }
    state = state.copyWith(loadingMore: true);
    try {
      final page = await _auth.withAccessToken(
        (token) => _api.getCommunities(
          token,
          query: state.query,
          limit: 20,
          cursor: cursor,
        ),
      );
      if (!mounted) {
        return;
      }
      final existing = state.communities.map((c) => c.id).toSet();
      final more = page.items.where((c) => !existing.contains(c.id)).toList();
      state = state.copyWith(
        loadingMore: false,
        communities: [...state.communities, ...more],
        nextCursor: page.nextCursor,
        setNextCursor: true,
      );
    } catch (_) {
      if (mounted) {
        state = state.copyWith(loadingMore: false);
      }
    }
  }
}
