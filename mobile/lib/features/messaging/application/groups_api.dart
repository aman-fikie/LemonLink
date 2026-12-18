import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

import '../../../core/config/api_config.dart';
import '../../auth/application/auth_api.dart';
import '../../auth/application/auth_models.dart';
import 'group_models.dart';

/// REST client for group conversations (FR-31 to FR-38). Group message
/// history, sending, read markers, and deletion use [MessagingApi] with the
/// same conversation id, because groups share the message endpoints.
abstract class GroupsApi {
  Future<GroupPage> getGroups(
    String accessToken, {
    int limit = 20,
    String? cursor,
  });

  Future<Group> createGroup(
    String accessToken, {
    required String title,
    required List<String> memberIds,
    String? avatarUrl,
  });

  Future<Group> getGroup(String accessToken, String groupId);

  Future<Group> updateGroup(
    String accessToken,
    String groupId, {
    String? title,
    String? avatarUrl,
  });

  Future<Group> addMembers(
    String accessToken,
    String groupId,
    List<String> userIds,
  );

  Future<void> removeMember(
    String accessToken,
    String groupId,
    String userId,
  );

  Future<Group> updateMemberRole(
    String accessToken,
    String groupId,
    String userId,
    String role,
  );
}

class HttpGroupsApi implements GroupsApi {
  HttpGroupsApi({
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
  Future<GroupPage> getGroups(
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
      '/groups',
      accessToken: accessToken,
      query: params,
    );
    return GroupPage.fromJson(json);
  }

  @override
  Future<Group> createGroup(
    String accessToken, {
    required String title,
    required List<String> memberIds,
    String? avatarUrl,
  }) async {
    final json = await _sendJson(
      'POST',
      '/groups',
      accessToken: accessToken,
      body: {
        'title': title,
        'memberIds': memberIds,
        if (avatarUrl != null && avatarUrl.isNotEmpty) 'avatarUrl': avatarUrl,
      },
    );
    return Group.fromJson(json);
  }

  @override
  Future<Group> getGroup(String accessToken, String groupId) async {
    final json = await _sendJson(
      'GET',
      '/groups/${Uri.encodeComponent(groupId)}',
      accessToken: accessToken,
    );
    return Group.fromJson(json);
  }

  @override
  Future<Group> updateGroup(
    String accessToken,
    String groupId, {
    String? title,
    String? avatarUrl,
  }) async {
    final json = await _sendJson(
      'PATCH',
      '/groups/${Uri.encodeComponent(groupId)}',
      accessToken: accessToken,
      body: {
        if (title != null) 'title': title,
        if (avatarUrl != null) 'avatarUrl': avatarUrl,
      },
    );
    return Group.fromJson(json);
  }

  @override
  Future<Group> addMembers(
    String accessToken,
    String groupId,
    List<String> userIds,
  ) async {
    final json = await _sendJson(
      'POST',
      '/groups/${Uri.encodeComponent(groupId)}/members',
      accessToken: accessToken,
      body: {'userIds': userIds},
    );
    return Group.fromJson(json);
  }

  @override
  Future<void> removeMember(
    String accessToken,
    String groupId,
    String userId,
  ) async {
    await _sendJson(
      'DELETE',
      '/groups/${Uri.encodeComponent(groupId)}/members/${Uri.encodeComponent(userId)}',
      accessToken: accessToken,
    );
  }

  @override
  Future<Group> updateMemberRole(
    String accessToken,
    String groupId,
    String userId,
    String role,
  ) async {
    final json = await _sendJson(
      'PATCH',
      '/groups/${Uri.encodeComponent(groupId)}/members/${Uri.encodeComponent(userId)}/role',
      accessToken: accessToken,
      body: {'role': role},
    );
    return Group.fromJson(json);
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
