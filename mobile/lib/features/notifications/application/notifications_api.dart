import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

import '../../../core/config/api_config.dart';
import '../../auth/application/auth_api.dart';
import '../../auth/application/auth_models.dart';
import 'notifications_models.dart';

abstract class NotificationsApi {
  Future<NotificationPage> getNotifications(
    String accessToken, {
    int limit = 20,
    String? cursor,
    List<String>? excludeTypes,
  });

  Future<int> getUnreadCount(String accessToken);

  Future<AppNotification> markRead(String accessToken, String notificationId);

  Future<int> markAllRead(String accessToken);

  Future<PushDevice> registerDevice(
    String accessToken, {
    required String provider,
    required String endpoint,
  });

  Future<void> deleteDevice(String accessToken, String deviceId);
}

class HttpNotificationsApi implements NotificationsApi {
  HttpNotificationsApi({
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
  Future<NotificationPage> getNotifications(
    String accessToken, {
    int limit = 20,
    String? cursor,
    List<String>? excludeTypes,
  }) async {
    final json = await _sendJson(
      'GET',
      '/notifications',
      accessToken: accessToken,
      query: {
        'limit': '$limit',
        if (cursor != null && cursor.isNotEmpty) 'cursor': cursor,
        if (excludeTypes != null && excludeTypes.isNotEmpty)
          'excludeTypes': excludeTypes.join(','),
      },
    );
    return NotificationPage.fromJson(json);
  }

  @override
  Future<int> getUnreadCount(String accessToken) async {
    final json = await _sendJson(
      'GET',
      '/notifications/unread-count',
      accessToken: accessToken,
    );
    return (json['unreadCount'] as num?)?.toInt() ?? 0;
  }

  @override
  Future<AppNotification> markRead(
    String accessToken,
    String notificationId,
  ) async {
    final json = await _sendJson(
      'PATCH',
      '/notifications/${Uri.encodeComponent(notificationId)}/read',
      accessToken: accessToken,
    );
    return AppNotification.fromJson(json);
  }

  @override
  Future<int> markAllRead(String accessToken) async {
    final json = await _sendJson(
      'POST',
      '/notifications/read-all',
      accessToken: accessToken,
      body: const <String, dynamic>{},
    );
    return (json['updated'] as num?)?.toInt() ?? 0;
  }

  @override
  Future<PushDevice> registerDevice(
    String accessToken, {
    required String provider,
    required String endpoint,
  }) async {
    final json = await _sendJson(
      'POST',
      '/devices',
      accessToken: accessToken,
      body: {'provider': provider, 'endpoint': endpoint},
    );
    return PushDevice.fromJson(json);
  }

  @override
  Future<void> deleteDevice(String accessToken, String deviceId) async {
    await _sendJson(
      'DELETE',
      '/devices/${Uri.encodeComponent(deviceId)}',
      accessToken: accessToken,
    );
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
        case 'PATCH':
          response = await _client
              .patch(
                uri,
                headers: headers,
                body: body == null ? null : jsonEncode(body),
              )
              .timeout(_timeout);
        case 'DELETE':
          response =
              await _client.delete(uri, headers: headers).timeout(_timeout);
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
      'NOTIFICATION_NOT_FOUND' || 'DEVICE_NOT_FOUND' => AuthError.notFound,
      _ => switch (status) {
          401 => AuthError.sessionExpired,
          404 => AuthError.notFound,
          _ => AuthError.unknown,
        },
    };
  }
}
