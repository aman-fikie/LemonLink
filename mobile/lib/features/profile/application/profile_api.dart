import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

import '../../../core/config/api_config.dart';
import '../../auth/application/auth_api.dart';
import '../../auth/application/auth_models.dart';
import 'profile_models.dart';

/// REST client for the NestJS profiles endpoints. Session handling is done by
/// [AuthController.withAccessToken]; this class only sends the token it gets.
abstract class ProfileApi {
  Future<MyProfile> getMyProfile(String accessToken);

  Future<MyProfile> createMyProfile(
    String accessToken, {
    required String displayName,
    String? bio,
    String locale = 'en',
  });

  Future<MyProfile> updateMyProfile(
    String accessToken, {
    String? displayName,
    String? bio,
    String? locale,
  });

  Future<MyProfile> uploadAvatar(
    String accessToken,
    List<int> bytes,
    String filename,
  );

  Future<PublicProfile> getPublicProfile(String accessToken, String username);
}

class HttpProfileApi implements ProfileApi {
  HttpProfileApi({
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
  Future<MyProfile> getMyProfile(String accessToken) async {
    final json = await _sendJson(
      'GET',
      '/profiles/me',
      accessToken: accessToken,
    );
    return MyProfile.fromJson(json);
  }

  @override
  Future<MyProfile> createMyProfile(
    String accessToken, {
    required String displayName,
    String? bio,
    String locale = 'en',
  }) async {
    final json = await _sendJson(
      'POST',
      '/profiles/me',
      accessToken: accessToken,
      body: {
        'displayName': displayName,
        if (bio != null) 'bio': bio,
        'locale': locale,
      },
    );
    return MyProfile.fromJson(json);
  }

  @override
  Future<MyProfile> updateMyProfile(
    String accessToken, {
    String? displayName,
    String? bio,
    String? locale,
  }) async {
    final json = await _sendJson(
      'PATCH',
      '/profiles/me',
      accessToken: accessToken,
      body: {
        if (displayName != null) 'displayName': displayName,
        if (bio != null) 'bio': bio,
        if (locale != null) 'locale': locale,
      },
    );
    return MyProfile.fromJson(json);
  }

  @override
  Future<MyProfile> uploadAvatar(
    String accessToken,
    List<int> bytes,
    String filename,
  ) async {
    final uri = Uri.parse('$_baseUrl/profiles/me/avatar');
    late http.Response response;
    try {
      final request = http.MultipartRequest('POST', uri)
        ..headers['Accept'] = 'application/json'
        ..headers['Authorization'] = 'Bearer $accessToken'
        ..files.add(
          http.MultipartFile.fromBytes('avatar', bytes, filename: filename),
        );
      final streamed = await _client.send(request).timeout(_timeout);
      response = await http.Response.fromStream(streamed);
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
    final json = _handleResponse(response);
    return MyProfile.fromJson(json);
  }

  @override
  Future<PublicProfile> getPublicProfile(
    String accessToken,
    String username,
  ) async {
    final encoded = Uri.encodeComponent(username.trim().toLowerCase());
    final json = await _sendJson(
      'GET',
      '/profiles/$encoded',
      accessToken: accessToken,
    );
    return PublicProfile.fromJson(json);
  }

  Future<Map<String, dynamic>> _sendJson(
    String method,
    String path, {
    required String accessToken,
    Map<String, dynamic>? body,
  }) async {
    final uri = Uri.parse('$_baseUrl$path');
    final headers = <String, String>{
      'Accept': 'application/json',
      if (body != null) 'Content-Type': 'application/json',
      'Authorization': 'Bearer $accessToken',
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
    return _handleResponse(response);
  }

  Map<String, dynamic> _handleResponse(http.Response response) {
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
      _mapErrorCode(
        response.statusCode,
        code is String ? code : null,
      ),
      code: code is String ? code : null,
      message:
          decoded?['message'] is String ? decoded!['message'] as String : null,
    );
  }

  AuthError _mapErrorCode(int status, String? code) {
    if (status == 413 || code == 'PAYLOAD_TOO_LARGE') {
      return AuthError.tooLarge;
    }
    return switch (code) {
      'PROFILE_NOT_FOUND' => AuthError.notFound,
      'INVALID_MEDIA_TYPE' => AuthError.invalidMedia,
      'VALIDATION_ERROR' => AuthError.validation,
      'TOKEN_EXPIRED' ||
      'SESSION_REVOKED' ||
      'UNAUTHORIZED' ||
      'INVALID_TOKEN' ||
      'REFRESH_TOKEN_INVALID' ||
      'REFRESH_TOKEN_REUSED' =>
        AuthError.sessionExpired,
      _ => status == 404 ? AuthError.notFound : AuthError.unknown,
    };
  }
}
