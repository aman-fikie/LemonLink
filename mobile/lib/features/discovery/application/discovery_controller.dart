import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../auth/application/auth_controller.dart';
import 'discovery_api.dart';
import 'discovery_models.dart';

final discoveryApiProvider = Provider<DiscoveryApi>((ref) => HttpDiscoveryApi());

final discoverySearchControllerProvider =
    StateNotifierProvider.autoDispose<DiscoverySearchController, DiscoverySearchState>(
  (ref) => DiscoverySearchController(
    ref.watch(discoveryApiProvider),
    ref.watch(authControllerProvider.notifier),
  ),
);

final myQrCodeProvider = FutureProvider.autoDispose<MyQrCode>((ref) {
  final api = ref.watch(discoveryApiProvider);
  final auth = ref.read(authControllerProvider.notifier);
  return auth.withAccessToken((token) => api.getMyQrCode(token));
});

enum DiscoverySearchStatus { idle, loading, success, error }

@immutable
class DiscoverySearchState {
  const DiscoverySearchState({
    this.status = DiscoverySearchStatus.idle,
    this.query = '',
    this.results = const [],
    this.error,
  });

  final DiscoverySearchStatus status;
  final String query;
  final List<DiscoveryProfile> results;
  final Object? error;

  DiscoverySearchState copyWith({
    DiscoverySearchStatus? status,
    String? query,
    List<DiscoveryProfile>? results,
    Object? error,
    bool clearError = false,
  }) {
    return DiscoverySearchState(
      status: status ?? this.status,
      query: query ?? this.query,
      results: results ?? this.results,
      error: clearError ? null : (error ?? this.error),
    );
  }
}

class DiscoverySearchController extends StateNotifier<DiscoverySearchState> {
  DiscoverySearchController(this._api, this._auth)
      : super(const DiscoverySearchState());

  final DiscoveryApi _api;
  final AuthController _auth;

  Future<void> search(String value) async {
    final query = value.trim();
    if (query.isEmpty) {
      state = const DiscoverySearchState();
      return;
    }
    state = state.copyWith(
      status: DiscoverySearchStatus.loading,
      query: query,
      results: const [],
      clearError: true,
    );
    try {
      final results = await _auth.withAccessToken(
        (token) => _api.search(token, query: query),
      );
      state = state.copyWith(
        status: DiscoverySearchStatus.success,
        query: query,
        results: results,
        clearError: true,
      );
    } catch (error) {
      state = state.copyWith(
        status: DiscoverySearchStatus.error,
        query: query,
        error: error,
      );
    }
  }

  void clear() {
    state = const DiscoverySearchState();
  }
}
