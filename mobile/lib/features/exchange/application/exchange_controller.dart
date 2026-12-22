import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../auth/application/auth_controller.dart';
import 'exchange_api.dart';
import 'exchange_models.dart';

/// REST client for Lemon Exchange and connection endpoints. Override in tests.
final exchangeApiProvider = Provider<ExchangeApi>((ref) => HttpExchangeApi());

final exchangeControllerProvider =
    StateNotifierProvider.autoDispose<ExchangeController, ExchangeState>((ref) {
  return ExchangeController(
    ref.watch(exchangeApiProvider),
    ref.watch(authControllerProvider.notifier),
  );
});

enum ExchangeLoadStatus { initial, loading, success, error }

@immutable
class ExchangeState {
  const ExchangeState({
    this.status = ExchangeLoadStatus.initial,
    this.incoming = const [],
    this.outgoing = const [],
    this.connections = const [],
    this.busyKeys = const {},
    this.error,
  });

  final ExchangeLoadStatus status;
  final List<LemonExchange> incoming;
  final List<LemonExchange> outgoing;
  final List<UserConnection> connections;

  /// Keys of actions currently in progress, for example `accept:<id>`.
  final Set<String> busyKeys;
  final Object? error;

  bool isBusy(String key) => busyKeys.contains(key);

  ExchangeState copyWith({
    ExchangeLoadStatus? status,
    List<LemonExchange>? incoming,
    List<LemonExchange>? outgoing,
    List<UserConnection>? connections,
    Set<String>? busyKeys,
    Object? error,
    bool clearError = false,
  }) {
    return ExchangeState(
      status: status ?? this.status,
      incoming: incoming ?? this.incoming,
      outgoing: outgoing ?? this.outgoing,
      connections: connections ?? this.connections,
      busyKeys: busyKeys ?? this.busyKeys,
      error: clearError ? null : (error ?? this.error),
    );
  }
}

/// Result of accepting a lemon. [exchange] carries the created conversation id
/// when acceptance succeeds.
@immutable
class ExchangeAcceptOutcome {
  const ExchangeAcceptOutcome({this.exchange, this.error});

  final LemonExchange? exchange;
  final Object? error;

  bool get succeeded => error == null;
}

/// State controller for Lemon Exchange: incoming/outgoing lists, connections,
/// and accept/decline/cancel/send/remove actions.
class ExchangeController extends StateNotifier<ExchangeState> {
  ExchangeController(this._api, this._auth) : super(const ExchangeState());

  final ExchangeApi _api;
  final AuthController _auth;

  /// Load incoming exchanges, outgoing exchanges, and connections.
  Future<void> load({bool silent = false}) async {
    if (!silent) {
      state = state.copyWith(
        status: ExchangeLoadStatus.loading,
        clearError: true,
      );
    }
    try {
      final result = await _auth.withAccessToken((token) {
        return Future.wait<Object>([
          _api.getExchanges(
            token,
            direction: ExchangeDirection.incoming,
            limit: 50,
          ),
          _api.getExchanges(
            token,
            direction: ExchangeDirection.outgoing,
            limit: 50,
          ),
          _api.getConnections(token, limit: 50),
        ]);
      });
      state = state.copyWith(
        status: ExchangeLoadStatus.success,
        incoming: (result[0] as ExchangePage).items,
        outgoing: (result[1] as ExchangePage).items,
        connections: (result[2] as ConnectionPage).items,
        busyKeys: const {},
        clearError: true,
      );
    } catch (error) {
      state = state.copyWith(
        status: ExchangeLoadStatus.error,
        busyKeys: const {},
        error: error,
      );
    }
  }

  /// Send a lemon from a profile screen. Returns null on success, or the
  /// error object on failure. Does not need the exchange lists.
  Future<Object?> sendLemon({
    required String recipientId,
    String? message,
  }) async {
    try {
      await _auth.withAccessToken(
        (token) => _api.sendLemon(
          token,
          recipientId: recipientId,
          message: message,
        ),
      );
      return null;
    } catch (error) {
      return error;
    }
  }

  Future<ExchangeAcceptOutcome> accept(String exchangeId) async {
    final key = 'accept:$exchangeId';
    state = state.copyWith(busyKeys: {...state.busyKeys, key});
    try {
      final exchange = await _auth.withAccessToken(
        (token) => _api.acceptExchange(token, exchangeId),
      );
      await load(silent: true);
      return ExchangeAcceptOutcome(exchange: exchange);
    } catch (error) {
      state = state.copyWith(busyKeys: {...state.busyKeys}..remove(key));
      return ExchangeAcceptOutcome(error: error);
    }
  }

  Future<Object?> decline(String exchangeId) {
    return _runAction(
      'decline:$exchangeId',
      (token) => _api.declineExchange(token, exchangeId),
    );
  }

  Future<Object?> cancel(String exchangeId) {
    return _runAction(
      'cancel:$exchangeId',
      (token) => _api.cancelExchange(token, exchangeId),
    );
  }

  Future<Object?> removeConnection(String userId) {
    return _runAction(
      'connection:$userId',
      (token) => _api.removeConnection(token, userId),
    );
  }

  Future<Object?> _runAction(
    String key,
    Future<void> Function(String accessToken) action,
  ) async {
    state = state.copyWith(busyKeys: {...state.busyKeys, key});
    try {
      await _auth.withAccessToken(action);
      await load(silent: true);
      return null;
    } catch (error) {
      state = state.copyWith(busyKeys: {...state.busyKeys}..remove(key));
      return error;
    }
  }
}
