import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

import '../../../core/config/api_config.dart';
import '../../auth/application/auth_api.dart';
import '../../auth/application/auth_models.dart';
import 'exchange_models.dart';

/// REST client for the Lemon Exchange and connection endpoints. Session
/// handling is done by [AuthController.withAccessToken].
abstract class ExchangeApi {
  Future<LemonExchange> sendLemon(
    String accessToken, {
    required String recipientId,
    String? message,
  });

  Future<ExchangePage> getExchanges(
    String accessToken, {
    ExchangeDirection? direction,
    ExchangeStatus? status,
    int limit = 20,
    String? cursor,
  });

  Future<LemonExchange> getExchange(String accessToken, String id);

  Future<LemonExchange> acceptExchange(String accessToken, String id);

  Future<LemonExchange> declineExchange(String accessToken, String id);

  Future<LemonExchange> cancelExchange(String accessToken, String id);

  Future<ConnectionPage> getConnections(
    String accessToken, {
    int limit = 20,
    String? cursor,
  });

  Future<void> removeConnection(String accessToken, String userId);
}

class HttpExchangeApi implements ExchangeApi {
  HttpExchangeApi({
    http.Client? client,
    String baseUrl = ApiConfig.baseUrl,
  })  : _client = client ?? http.Client(),
        _baseUrl = baseUrl.endsWith('/')
            ? baseUrl.substring(0, baseUrl.length - 1)
            : baseUrl;

  final http.Client _client;
  final String _baseUrl;

  static const Duration _timeout = Duration(seconds: 20);

  @override
  Future<LemonExchange> sendLemon(
    String accessToken, {
    required String recipientId,
    String? message,
  }) async {
    final json = await _sendJson(
      'POST',
      '/lemon-exchanges',
      accessToken: accessToken,
      body: {
        'recipientId': recipientId,
        if (message != null && message.trim().isNotEmpty)
          'message': message.trim(),
      },
    );
    return LemonExchange.fromJson(json);
  }

  @override
  Future<ExchangePage> getExchanges(
    String accessToken, {
    ExchangeDirection? direction,
    ExchangeStatus? status,
    int limit = 20,
    String? cursor,
  }) async {
    final params = <String, String>{'limit': '$limit'};
    if (direction != null) {
      params['direction'] = direction.name;
    }
    if (status != null) {
      params['status'] = status.name;
    }
    if (cursor != null && cursor.isNotEmpty) {
      params['cursor'] = cursor;
    }
    final json = await _sendJson(
      'GET',
      '/lemon-exchanges',
      accessToken: accessToken,
      query: params,
    );
    return ExchangePage.fromJson(json);
  }

  @override
  Future<LemonExchange> getExchange(String accessToken, String id) async {
    final json = await _sendJson(
      'GET',
      '/lemon-exchanges/${Uri.encodeComponent(id)}',
      accessToken: accessToken,
    );
    return LemonExchange.fromJson(json);
  }

  @override
  Future<LemonExchange> acceptExchange(String accessToken, String id) async {
    final json = await _sendJson(
      'POST',
      '/lemon-exchanges/${Uri.encodeComponent(id)}/accept',
      accessToken: accessToken,
    );
    return LemonExchange.fromJson(json);
  }

  @override
  Future<LemonExchange> declineExchange(String accessToken, String id) async {
    final json = await _sendJson(
      'POST',
      '/lemon-exchanges/${Uri.encodeComponent(id)}/decline',
      accessToken: accessToken,
    );
    return LemonExchange.fromJson(json);
  }

  @override
  Future<LemonExchange> cancelExchange(String accessToken, String id) async {
    final json = await _sendJson(
      'POST',
      '/lemon-exchanges/${Uri.encodeComponent(id)}/cancel',
      accessToken: accessToken,
    );
    return LemonExchange.fromJson(json);
  }

  @override
  Future<ConnectionPage> getConnections(
    String accessToken, {
    int limit = 20,
    String? cursor,
  }) async {
    final params = <String, String>{'limit': '$limit'};
    if (cursor != null && cursor.isNotEmpty) {
      params['cursor'] = cursor;
    }
    final json = await _sendJson(
      'GET',
      '/connections',
      accessToken: accessToken,
      query: params,
    );
    return ConnectionPage.fromJson(json);
  }

  @override
  Future<void> removeConnection(String accessToken, String userId) async {
    final uri = Uri.parse(
      '$_baseUrl/connections/${Uri.encodeComponent(userId)}',
    );
    late http.Response response;
    try {
      response = await _client
          .delete(uri, headers: _headers(accessToken))
          .timeout(_timeout);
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
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw _error(response);
    }
  }

  Map<String, String> _headers(String accessToken, {bool json = false}) => {
        'Accept': 'application/json',
        if (json) 'Content-Type': 'application/json',
        'Authorization': 'Bearer $accessToken',
      };

  Future<Map<String, dynamic>> _sendJson(
    String method,
    String path, {
    required String accessToken,
    Map<String, dynamic>? body,
    Map<String, String>? query,
  }) async {
    final uri = Uri.parse('$_baseUrl$path').replace(
      queryParameters: (query == null || query.isEmpty) ? null : query,
    );
    final headers = _headers(accessToken, json: body != null);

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

    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw _error(response);
    }
    if (response.bodyBytes.isEmpty) {
      return <String, dynamic>{};
    }
    final decoded = jsonDecode(utf8.decode(response.bodyBytes));
    if (decoded is! Map<String, dynamic>) {
      throw const AuthApiException(AuthError.unknown);
    }
    return decoded;
  }

  AuthApiException _error(http.Response response) {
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
    final code = decoded?['code'];
    return AuthApiException(
      _mapErrorCode(response.statusCode, code is String ? code : null),
      code: code is String ? code : null,
      message:
          decoded?['message'] is String ? decoded!['message'] as String : null,
    );
  }

  AuthError _mapErrorCode(int status, String? code) {
    return switch (code) {
      'TOKEN_EXPIRED' ||
      'SESSION_REVOKED' ||
      'UNAUTHORIZED' ||
      'INVALID_TOKEN' ||
      'REFRESH_TOKEN_INVALID' ||
      'REFRESH_TOKEN_REUSED' =>
        AuthError.sessionExpired,
      'VALIDATION_ERROR' => AuthError.validation,
      _ => switch (status) {
          401 => AuthError.sessionExpired,
          404 => AuthError.notFound,
          _ => AuthError.unknown,
        },
    };
  }
}
