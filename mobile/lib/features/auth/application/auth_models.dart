import 'package:material_ui/material_ui.dart';

/// Authentication errors mapped from API error codes and transport failures.
enum AuthError {
  /// Wrong identifier or password.
  invalidCredentials,

  /// Username, email, or phone is already taken.
  accountExists,

  /// User is under 13, or the date of birth was rejected.
  ageRestricted,

  /// Password is on the common-password list.
  weakPassword,

  /// Account is suspended or deleted.
  accountInactive,

  /// Access token expired or the session was revoked.
  sessionExpired,

  /// Request data failed backend validation.
  validation,

  /// The API could not be reached.
  network,

  /// The requested profile is missing or not visible (blocked or inactive).
  notFound,

  /// The selected image type is not allowed.
  invalidMedia,

  /// The selected image is too large.
  tooLarge,

  /// Any unexpected failure.
  unknown,
}

/// Status of the current authentication action (login, register, profile save).
enum AuthActionStatus { idle, loading, success, error }

/// Session state restored or changed independently of a form action.
enum AuthSessionStatus { restoring, unauthenticated, authenticated }

/// Access and refresh token pair returned by the API.
@immutable
class AuthTokens {
  const AuthTokens({
    required this.accessToken,
    required this.refreshToken,
    this.tokenType = 'Bearer',
    this.expiresIn = 900,
  });

  final String accessToken;
  final String refreshToken;
  final String tokenType;
  final int expiresIn;

  factory AuthTokens.fromJson(Map<String, dynamic> json) {
    return AuthTokens(
      accessToken: json['accessToken'] as String,
      refreshToken: json['refreshToken'] as String,
      tokenType: (json['tokenType'] as String?) ?? 'Bearer',
      expiresIn: (json['expiresIn'] as num?)?.toInt() ?? 900,
    );
  }
}

/// Account information owned by the signed-in user.
///
/// The server never returns date of birth or password data. Email and phone
/// are only present in the owner's own account payload.
@immutable
class AuthUser {
  const AuthUser({
    required this.id,
    required this.username,
    required this.displayName,
    this.email,
    this.phone,
    this.bio,
    this.localeCode = 'en',
    this.role = 'user',
    this.status = 'active',
    this.ageBand = '18+',
  });

  final String id;
  final String username;
  final String displayName;
  final String? email;
  final String? phone;
  final String? bio;
  final String localeCode;
  final String role;
  final String status;
  final String ageBand;

  factory AuthUser.fromJson(Map<String, dynamic> json) {
    return AuthUser(
      id: json['id'] as String,
      username: json['username'] as String,
      displayName: (json['displayName'] as String?) ?? '',
      email: json['email'] as String?,
      phone: json['phone'] as String?,
      bio: json['bio'] as String?,
      localeCode: (json['locale'] as String?) ?? 'en',
      role: (json['role'] as String?) ?? 'user',
      status: (json['status'] as String?) ?? 'active',
      ageBand: (json['ageBand'] as String?) ?? '18+',
    );
  }
}

/// User and token pair returned by register, login, and refresh.
@immutable
class AuthSession {
  const AuthSession({required this.user, required this.tokens});

  final AuthUser user;
  final AuthTokens tokens;
}

/// Authentication state exposed to screens and the router.
@immutable
class AuthState {
  const AuthState({
    this.sessionStatus = AuthSessionStatus.restoring,
    this.status = AuthActionStatus.idle,
    this.user,
    this.error,
  });

  final AuthSessionStatus sessionStatus;

  /// Status of the last form action.
  final AuthActionStatus status;

  /// The signed-in user, or null while signed out.
  final AuthUser? user;

  /// Last error from an authentication action.
  final AuthError? error;

  bool get isAuthenticated =>
      sessionStatus == AuthSessionStatus.authenticated && user != null;
  bool get isLoading => status == AuthActionStatus.loading;
  bool get isRestoring => sessionStatus == AuthSessionStatus.restoring;

  AuthState copyWith({
    AuthSessionStatus? sessionStatus,
    AuthActionStatus? status,
    AuthUser? user,
    bool clearUser = false,
    AuthError? error,
    bool clearError = false,
  }) {
    return AuthState(
      sessionStatus: sessionStatus ?? this.sessionStatus,
      status: status ?? this.status,
      user: clearUser ? null : (user ?? this.user),
      error: clearError ? null : (error ?? this.error),
    );
  }
}
