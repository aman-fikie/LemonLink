import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

import '../../../core/config/api_config.dart';
import '../../auth/application/auth_api.dart';
import '../../auth/application/auth_models.dart';
import 'discovery_models.dart';

abstract class DiscoveryApi {
  Future<List<DiscoveryProfile>> search(
    String accessToken, {
    String? query,
    String? username,
    String? displayName,
    int limit = 20,
  });

  Future<MyQrCode> getMyQrCode(String accessToken);
}

class HttpDiscoveryApi implements DiscoveryApi {
  HttpDiscoveryApi({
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
  Future<List<DiscoveryProfile>> search(
    String accessToken, {
    String? query,
    String? username,
    String? displayName,
    int limit = 20,
  }) async {
    final params = <String, String>{'limit': '$limit'};
    if (query != null && query.trim().isNotEmpty) {
      params['q'] = query.trim();
    }
    if (username != null && username.trim().isNotEmpty) {
      params['username'] = username.trim();
    }
    if (displayName != null && displayName.trim().isNotEmpty) {
      params['displayName'] = displayName.trim();
    }
    final uri = Uri.parse('$_baseUrl/discovery/search')
        .replace(queryParameters: params);
    final response = await _client
        .get(
          uri,
          headers: {
            'Accept': 'application/json',
            'Authorization': 'Bearer $accessToken',
          },
        )
        .timeout(_timeout);
    return _decodeList(response);
  }

  @override
  Future<MyQrCode> getMyQrCode(String accessToken) async {
    final uri = Uri.parse('$_baseUrl/discovery/qr/me');
    final response = await _client
        .get(
          uri,
          headers: {
            'Accept': 'application/json',
            'Authorization': 'Bearer $accessToken',
          },
        )
        .timeout(_timeout);
    final json = _decodeObject(response);
    return MyQrCode.fromJson(json);
  }

  List<DiscoveryProfile> _decodeList(http.Response response) {
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw _error(response);
    }
    final decoded = jsonDecode(utf8.decode(response.bodyBytes));
    if (decoded is! List) {
      throw const AuthApiException(AuthError.unknown);
    }
    return decoded
        .whereType<Map<String, dynamic>>()
        .map(DiscoveryProfile.fromJson)
        .toList();
  }

  Map<String, dynamic> _decodeObject(http.Response response) {
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw _error(response);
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
      message: decoded?['message'] is String
          ? decoded!['message'] as String
          : null,
    );
  }

  AuthError _mapErrorCode(int status, String? code) {
    return switch (code) {
      'PROFILE_NOT_FOUND' => AuthError.notFound,
      'VALIDATION_ERROR' => AuthError.validation,
      'TOKEN_EXPIRED' ||
      'SESSION_REVOKED' ||
      'UNAUTHORIZED' ||
      'INVALID_TOKEN' =>
        AuthError.sessionExpired,
      _ => status == 404 ? AuthError.notFound : AuthError.unknown,
    };
  }
}
