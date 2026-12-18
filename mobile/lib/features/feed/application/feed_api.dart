import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:http/http.dart' as http;

import '../../../core/config/api_config.dart';
import '../../auth/application/auth_api.dart';
import '../../auth/application/auth_models.dart';
import 'feed_models.dart';

abstract class FeedApi {
  Future<FeedPage> getFeed(
    String accessToken, {
    int limit = 20,
    String? cursor,
  });

  Future<FeedPost> getPost(String accessToken, String postId);

  Future<FeedPost> createPost(
    String accessToken, {
    String body = '',
    String? mediaUrl,
    String visibility = 'public',
  });

  Future<FeedPost> updatePost(
    String accessToken,
    String postId, {
    String? body,
    String? mediaUrl,
    String? visibility,
  });

  Future<void> deletePost(String accessToken, String postId);

  Future<String> uploadMedia(
    String accessToken,
    Uint8List bytes,
    String filename,
  );
}

class HttpFeedApi implements FeedApi {
  HttpFeedApi({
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
  Future<FeedPage> getFeed(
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
      '/posts',
      accessToken: accessToken,
      query: params,
    );
    return FeedPage.fromJson(json);
  }

  @override
  Future<FeedPost> getPost(String accessToken, String postId) async {
    final json = await _sendJson(
      'GET',
      '/posts/${Uri.encodeComponent(postId)}',
      accessToken: accessToken,
    );
    return FeedPost.fromJson(json);
  }

  @override
  Future<FeedPost> createPost(
    String accessToken, {
    String body = '',
    String? mediaUrl,
    String visibility = 'public',
  }) async {
    final json = await _sendJson(
      'POST',
      '/posts',
      accessToken: accessToken,
      body: {
        'body': body,
        if (mediaUrl != null && mediaUrl.isNotEmpty) 'mediaUrl': mediaUrl,
        'visibility': visibility,
      },
    );
    return FeedPost.fromJson(json);
  }

  @override
  Future<FeedPost> updatePost(
    String accessToken,
    String postId, {
    String? body,
    String? mediaUrl,
    String? visibility,
  }) async {
    final payload = <String, dynamic>{};
    if (body != null) payload['body'] = body;
    if (mediaUrl != null) payload['mediaUrl'] = mediaUrl;
    if (visibility != null) payload['visibility'] = visibility;
    final json = await _sendJson(
      'PATCH',
      '/posts/${Uri.encodeComponent(postId)}',
      accessToken: accessToken,
      body: payload,
    );
    return FeedPost.fromJson(json);
  }

  @override
  Future<void> deletePost(String accessToken, String postId) async {
    await _sendJson(
      'DELETE',
      '/posts/${Uri.encodeComponent(postId)}',
      accessToken: accessToken,
    );
  }

  @override
  Future<String> uploadMedia(
    String accessToken,
    Uint8List bytes,
    String filename,
  ) async {
    final uri = Uri.parse('$_baseUrl/posts/media');
    final request = http.MultipartRequest('POST', uri)
      ..headers['Authorization'] = 'Bearer $accessToken'
      ..files.add(
        http.MultipartFile.fromBytes('media', bytes, filename: filename),
      );
    http.StreamedResponse streamed;
    try {
      streamed = await request.send().timeout(_timeout);
    } on TimeoutException {
      throw const AuthApiException(AuthError.network);
    }
    final response = await http.Response.fromStream(streamed);
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw _error(response);
    }
    final decoded = jsonDecode(utf8.decode(response.bodyBytes));
    if (decoded is! Map<String, dynamic>) {
      throw const AuthApiException(AuthError.unknown);
    }
    return decoded['mediaUrl'] as String;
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
          response = await _client
              .delete(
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
      'INVALID_TOKEN' => AuthError.sessionExpired,
      'VALIDATION_ERROR' => AuthError.validation,
      _ => switch (status) {
          401 => AuthError.sessionExpired,
          404 => AuthError.notFound,
          _ => AuthError.unknown,
        },
    };
  }
}