import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:http/http.dart' as http;

import '../../../core/config/api_config.dart';
import '../../auth/application/auth_api.dart';
import '../../auth/application/auth_models.dart';
import 'stories_models.dart';

abstract class StoriesApi {
  Future<StoryFeed> getStories(String accessToken);

  Future<Story> createStory(
    String accessToken, {
    String? caption,
    String? mediaUrl,
    String visibility = 'public',
  });

  Future<void> deleteStory(String accessToken, String storyId);

  Future<String> uploadMedia(
    String accessToken,
    Uint8List bytes,
    String filename,
  );
}

class HttpStoriesApi implements StoriesApi {
  HttpStoriesApi({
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
  Future<StoryFeed> getStories(String accessToken) async {
    final json = await _sendJson(
      'GET',
      '/stories',
      accessToken: accessToken,
    );
    return StoryFeed.fromJson(json);
  }

  @override
  Future<Story> createStory(
    String accessToken, {
    String? caption,
    String? mediaUrl,
    String visibility = 'public',
  }) async {
    final json = await _sendJson(
      'POST',
      '/stories',
      accessToken: accessToken,
      body: {
        if (caption != null && caption.isNotEmpty) 'caption': caption,
        if (mediaUrl != null && mediaUrl.isNotEmpty) 'mediaUrl': mediaUrl,
        'visibility': visibility,
      },
    );
    return Story.fromJson(json);
  }

  @override
  Future<void> deleteStory(String accessToken, String storyId) async {
    await _sendJson(
      'DELETE',
      '/stories/${Uri.encodeComponent(storyId)}',
      accessToken: accessToken,
    );
  }

  @override
  Future<String> uploadMedia(
    String accessToken,
    Uint8List bytes,
    String filename,
  ) async {
    final uri = Uri.parse('$_baseUrl/stories/media');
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
  }) async {
    final uri = Uri.parse('$_baseUrl$path');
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
      'INVALID_TOKEN' =>
        AuthError.sessionExpired,
      'VALIDATION_ERROR' || 'INVALID_MEDIA_TYPE' => AuthError.validation,
      'STORY_NOT_FOUND' => AuthError.notFound,
      _ => switch (status) {
          401 => AuthError.sessionExpired,
          404 => AuthError.notFound,
          _ => AuthError.unknown,
        },
    };
  }
}
