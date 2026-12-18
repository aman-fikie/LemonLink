import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'auth_api.dart';
import 'auth_models.dart';
import 'token_store.dart';

/// Whether the onboarding slides were completed in this app session.
final onboardingCompletedProvider = StateProvider<bool>((ref) => false);

/// REST client for the LEMONLINK authentication API. Override in tests with a
/// fake implementation.
final authApiProvider = Provider<AuthApi>((ref) => HttpAuthApi());

/// Secure token storage. Override in tests with an in-memory store.
final tokenStoreProvider = Provider<TokenStore>((ref) => SecureTokenStore());

/// Authentication state (Riverpod). Tokens are stored in [TokenStore], so a
/// restarted app can restore the session; the server validates the session on
/// every request, so logout works across backend instances.
final authControllerProvider =
    StateNotifierProvider<AuthController, AuthState>((ref) {
  return AuthController(
    ref.watch(authApiProvider),
    ref.watch(tokenStoreProvider),
  );
});

class AuthController extends StateNotifier<AuthState> {
  AuthController(this._api, this._store) : super(const AuthState());

  final AuthApi _api;
  final TokenStore _store;

  void clearStatus() {
    state = state.copyWith(status: AuthActionStatus.idle, clearError: true);
  }

  /// Restore a saved session at app start. An expired access token is
  /// refreshed once; a revoked or expired refresh token clears local tokens.
  Future<void> restoreSession() async {
    state = state.copyWith(sessionStatus: AuthSessionStatus.restoring);
    try {
      final tokens = await _store.read();
      if (tokens == null) {
        state =
            const AuthState(sessionStatus: AuthSessionStatus.unauthenticated);
        return;
      }

      try {
        final user = await _api.getMe(tokens.accessToken);
        state = state.copyWith(
          sessionStatus: AuthSessionStatus.authenticated,
          status: AuthActionStatus.idle,
          user: user,
          clearError: true,
        );
      } on AuthApiException catch (error) {
        if (error.error == AuthError.sessionExpired) {
          final refreshed = await _refreshSession(tokens.refreshToken);
          if (refreshed != null) {
            state = state.copyWith(
              sessionStatus: AuthSessionStatus.authenticated,
              status: AuthActionStatus.idle,
              user: refreshed.user,
              clearError: true,
            );
          }
        } else {
          // Network error: keep tokens for the next launch and show the
          // signed-out screens.
          state = const AuthState(
            sessionStatus: AuthSessionStatus.unauthenticated,
          );
        }
      }
    } catch (_) {
      state = const AuthState(sessionStatus: AuthSessionStatus.unauthenticated);
    }
  }

  /// Returns `true` on success. On failure, [AuthState.error] is set.
  Future<bool> login({
    required String identifier,
    required String password,
  }) async {
    state = state.copyWith(status: AuthActionStatus.loading, clearError: true);
    try {
      final session = await _api.login(
        identifier: identifier.trim(),
        password: password,
      );
      await _applySession(session);
      return true;
    } on AuthApiException catch (error) {
      state = state.copyWith(
        status: AuthActionStatus.error,
        error: error.error,
      );
      return false;
    } catch (_) {
      state = state.copyWith(
        status: AuthActionStatus.error,
        error: AuthError.unknown,
      );
      return false;
    }
  }

  /// Creates the account and signs it in. Returns `true` on success.
  Future<bool> register({
    required String fullName,
    required String username,
    required String identifier,
    required String password,
    required String dateOfBirth,
  }) async {
    state = state.copyWith(status: AuthActionStatus.loading, clearError: true);
    final trimmedIdentifier = identifier.trim();
    final isEmail = trimmedIdentifier.contains('@');
    try {
      final session = await _api.register(
        username: username.trim(),
        email: isEmail ? trimmedIdentifier : null,
        phone: isEmail ? null : trimmedIdentifier,
        password: password,
        dateOfBirth: dateOfBirth,
        displayName: fullName.trim(),
      );
      await _applySession(session);
      return true;
    } on AuthApiException catch (error) {
      state = state.copyWith(
        status: AuthActionStatus.error,
        error: error.error,
      );
      return false;
    } catch (_) {
      state = state.copyWith(
        status: AuthActionStatus.error,
        error: AuthError.unknown,
      );
      return false;
    }
  }

  /// Saves the initial profile through PATCH /auth/me.
  Future<bool> completeProfile({
    required String displayName,
    required String bio,
    required String localeCode,
  }) async {
    state = state.copyWith(status: AuthActionStatus.loading, clearError: true);
    try {
      final user = await _authorized(
        (accessToken) => _api.updateMe(
          accessToken,
          displayName: displayName.trim(),
          bio: bio.trim(),
          locale: localeCode,
        ),
      );
      state = state.copyWith(
        status: AuthActionStatus.success,
        user: user,
        clearError: true,
      );
      return true;
    } on AuthApiException catch (error) {
      state = state.copyWith(
        status: AuthActionStatus.error,
        error: error.error,
      );
      return false;
    } catch (_) {
      state = state.copyWith(
        status: AuthActionStatus.error,
        error: AuthError.unknown,
      );
      return false;
    }
  }

  /// Revokes the current session on the server (best effort) and clears all
  /// local tokens and state.
  Future<void> logout() async {
    state = state.copyWith(status: AuthActionStatus.loading, clearError: true);
    final tokens = await _store.read();
    if (tokens != null) {
      try {
        await _api.logout(tokens.accessToken);
      } catch (_) {
        // Local sign-out must still succeed if the API is unreachable. The
        // server session expires or is revoked on the next successful request.
      }
    }
    await _store.clear();
    state = const AuthState(sessionStatus: AuthSessionStatus.unauthenticated);
  }

  /// Run a call that needs the current access token. An expired access token
  /// is refreshed once using the stored refresh token. Profile requests reuse
  /// this so authentication behavior stays in one place.
  Future<T> withAccessToken<T>(
    Future<T> Function(String accessToken) call,
  ) {
    return _authorized(call);
  }

  /// Reload the signed-in account after a profile update so screens that read
  /// AuthUser (for example the home greeting) show the new values.
  Future<void> refreshCurrentUser() async {
    try {
      final user = await _authorized((token) => _api.getMe(token));
      state = state.copyWith(user: user);
    } catch (_) {
      // Session errors are already reflected by _authorized; other errors can
      // be retried by the next profile load.
    }
  }

  Future<void> _applySession(AuthSession session) async {
    await _store.write(session.tokens);
    state = state.copyWith(
      sessionStatus: AuthSessionStatus.authenticated,
      status: AuthActionStatus.success,
      user: session.user,
      clearError: true,
    );
  }

  /// Calls an endpoint with the access token. On a 401 session error, rotates
  /// the refresh token once and retries.
  Future<T> _authorized<T>(
    Future<T> Function(String accessToken) call,
  ) async {
    final tokens = await _store.read();
    if (tokens == null) {
      _expireSession();
      throw const AuthApiException(AuthError.sessionExpired);
    }

    try {
      return await call(tokens.accessToken);
    } on AuthApiException catch (error) {
      if (error.error != AuthError.sessionExpired) {
        rethrow;
      }
      final refreshed = await _refreshSession(tokens.refreshToken);
      if (refreshed == null) {
        throw const AuthApiException(AuthError.sessionExpired);
      }
      return await call(refreshed.tokens.accessToken);
    }
  }

  Future<AuthSession?> _refreshSession(String refreshToken) async {
    try {
      final session = await _api.refresh(refreshToken);
      await _store.write(session.tokens);
      return session;
    } on AuthApiException catch (error) {
      if (error.error == AuthError.sessionExpired) {
        await _store.clear();
        _expireSession();
        return null;
      }
      rethrow;
    }
  }

  void _expireSession() {
    state = const AuthState(
      sessionStatus: AuthSessionStatus.unauthenticated,
      status: AuthActionStatus.error,
      error: AuthError.sessionExpired,
    );
  }
}
