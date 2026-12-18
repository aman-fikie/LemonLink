import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

import '../../../core/config/api_config.dart';
import 'auth_models.dart';

/// Error thrown by [AuthApi] implementations. Screens localize
/// [AuthApiException.error]; [code] is the backend's stable error code.
class AuthApiException implements Exception {
  const AuthApiException(this.error, {this.code, this.message});

  final AuthError error;
  final String? code;
  final String? message;

  @override
  String toString() => 'AuthApiException($error, code: $code)';
}

/// Authentication API used by [AuthController]. Tests replace this with a
/// fake; the app uses [HttpAuthApi].
abstract class AuthApi {
  Future<AuthSession> register({
    required String username,
    String? email,
    String? phone,
    required String password,
    required String dateOfBirth,
    required String displayName,
  });

  Future<AuthSession> login({
    required String identifier,
    required String password,
  });

  Future<AuthSession> refresh(String refreshToken);

  Future<void> logout(String accessToken);

  Future<AuthUser> getMe(String accessToken);

  Future<AuthUser> updateMe(
    String accessToken, {
    String? displayName,
    String? bio,
    String? locale,
  });
}

/// REST client for the NestJS authentication endpoints.
class HttpAuthApi implements AuthApi {
  HttpAuthApi({
    http.Client? client,
    String baseUrl = ApiConfig.baseUrl,
  })  : _client = client ?? http.Client(),
        _baseUrl = baseUrl.endsWith('/')
            ? baseUrl.substring(0, baseUrl.length - 1)
            : baseUrl;

  final http.Client _client;
  final String _baseUrl;

  static const Duration _timeout = Duration(seconds: 15);

  @override
  Future<AuthSession> register({
    required String username,
    String? email,
    String? phone,
    required String password,
    required String dateOfBirth,
    required String displayName,
  }) async {
    final json = await _send(
      'POST',
      '/auth/register',
      body: {
        'username': username,
        if (email != null && email.isNotEmpty) 'email': email,
        if (phone != null && phone.isNotEmpty) 'phone': phone,
        'password': password,
        'dateOfBirth': dateOfBirth,
        'displayName': displayName,
      },
    );
    return _sessionFrom(json);
  }

  @override
  Future<AuthSession> login({
    required String identifier,
    required String password,
  }) async {
    final json = await _send(
      'POST',
      '/auth/login',
      body: {'identifier': identifier, 'password': password},
    );
    return _sessionFrom(json);
  }

  @override
  Future<AuthSession> refresh(String refreshToken) async {
    final json = await _send(
      'POST',
      '/auth/refresh',
      body: {'refreshToken': refreshToken},
    );
    return _sessionFrom(json);
  }

  @override
  Future<void> logout(String accessToken) async {
    await _send('POST', '/auth/logout', accessToken: accessToken);
  }

  @override
  Future<AuthUser> getMe(String accessToken) async {
    final json = await _send('GET', '/auth/me', accessToken: accessToken);
    return AuthUser.fromJson(json);
  }

  @override
  Future<AuthUser> updateMe(
    String accessToken, {
    String? displayName,
    String? bio,
    String? locale,
  }) async {
    final json = await _send(
      'PATCH',
      '/auth/me',
      accessToken: accessToken,
      body: {
        if (displayName != null) 'displayName': displayName,
        if (bio != null) 'bio': bio,
        if (locale != null) 'locale': locale,
      },
    );
    return AuthUser.fromJson(json);
  }

  AuthSession _sessionFrom(Map<String, dynamic> json) {
    return AuthSession(
      user: AuthUser.fromJson(json['user'] as Map<String, dynamic>),
      tokens: AuthTokens.fromJson(json['tokens'] as Map<String, dynamic>),
    );
  }

  Future<Map<String, dynamic>> _send(
    String method,
    String path, {
    Map<String, dynamic>? body,
    String? accessToken,
  }) async {
    final uri = Uri.parse('$_baseUrl$path');
    final headers = <String, String>{
      'Accept': 'application/json',
      if (body != null) 'Content-Type': 'application/json',
      if (accessToken != null) 'Authorization': 'Bearer $accessToken',
    };

    http.Response response;
    try {
      switch (method) {
        case 'GET':
          response = await _client.get(uri, headers: headers).timeout(_timeout);
        case 'POST':
          response = await _client
              .post(
                uri,
                headers: headers,
                body: body == null ? null : jsonEncode(body),
              )
              .timeout(_timeout);
        case 'PATCH':
          response = await _client
              .patch(
                uri,
                headers: headers,
                body: body == null ? null : jsonEncode(body),
              )
              .timeout(_timeout);
        default:
          throw const AuthApiException(AuthError.unknown);
      }
    } on TimeoutException {
      throw const AuthApiException(AuthError.network);
    } on http.ClientException {
      throw const AuthApiException(AuthError.network);
    } catch (error) {
      if (error is AuthApiException) {
        rethrow;
      }
      throw const AuthApiException(AuthError.network);
    }

    Map<String, dynamic>? decoded;
    if (response.bodyBytes.isNotEmpty) {
      try {
        final value = jsonDecode(utf8.decode(response.bodyBytes));
        if (value is Map<String, dynamic>) {
          decoded = value;
        }
      } catch (_) {
        decoded = null;
      }
    }

    if (response.statusCode >= 200 && response.statusCode < 300) {
      return decoded ?? <String, dynamic>{};
    }

    final code = decoded?['code'];
    throw AuthApiException(
      _mapErrorCode(code is String ? code : null),
      code: code is String ? code : null,
      message:
          decoded?['message'] is String ? decoded!['message'] as String : null,
    );
  }

  AuthError _mapErrorCode(String? code) {
    return switch (code) {
      'INVALID_CREDENTIALS' => AuthError.invalidCredentials,
      'ACCOUNT_EXISTS' => AuthError.accountExists,
      'AGE_RESTRICTED' => AuthError.ageRestricted,
      'WEAK_PASSWORD' => AuthError.weakPassword,
      'ACCOUNT_INACTIVE' => AuthError.accountInactive,
      'TOKEN_EXPIRED' ||
      'SESSION_REVOKED' ||
      'UNAUTHORIZED' ||
      'INVALID_TOKEN' ||
      'REFRESH_TOKEN_INVALID' ||
      'REFRESH_TOKEN_REUSED' =>
        AuthError.sessionExpired,
      'VALIDATION_ERROR' => AuthError.validation,
      _ => AuthError.unknown,
    };
  }
}
