import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

import '../../../core/config/api_config.dart';
import '../../auth/application/auth_api.dart';
import '../../auth/application/auth_models.dart';
import 'community_models.dart';

/// REST client for communities and approval-based membership (FR-58 to FR-65).
abstract class CommunitiesApi {
  Future<CommunityPage> getCommunities(
    String accessToken, {
    String? query,
    String? category,
    int limit = 20,
    String? cursor,
  });

  Future<Community> getCommunity(String accessToken, String communityId);

  Future<Community> createCommunity(
    String accessToken, {
    required String name,
    required String description,
    required String category,
    String? avatarUrl,
  });

  Future<Community> updateCommunity(
    String accessToken,
    String communityId, {
    String? name,
    String? description,
    String? category,
    String? avatarUrl,
  });

  Future<CommunityJoinRequest> requestToJoin(
    String accessToken,
    String communityId,
  );

  Future<List<CommunityJoinRequest>> getJoinRequests(
    String accessToken,
    String communityId, {
    String status = 'pending',
  });

  Future<CommunityJoinRequest> approveRequest(
    String accessToken,
    String requestId,
  );

  Future<CommunityJoinRequest> rejectRequest(
    String accessToken,
    String requestId,
  );

  Future<void> removeMember(
    String accessToken,
    String communityId,
    String userId,
  );

  Future<Community> updateMemberRole(
    String accessToken,
    String communityId,
    String userId,
    String role,
  );
}

class HttpCommunitiesApi implements CommunitiesApi {
  HttpCommunitiesApi({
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
  Future<CommunityPage> getCommunities(
    String accessToken, {
    String? query,
    String? category,
    int limit = 20,
    String? cursor,
  }) async {
    final params = <String, String>{'limit': '$limit'};
    if (query != null && query.trim().isNotEmpty) {
      params['q'] = query.trim();
    }
    if (category != null && category.trim().isNotEmpty) {
      params['category'] = category.trim();
    }
    if (cursor != null && cursor.isNotEmpty) {
      params['cursor'] = cursor;
    }
    final json = await _sendJson(
      'GET',
      '/communities',
      accessToken: accessToken,
      query: params,
    );
    return CommunityPage.fromJson(json);
  }

  @override
  Future<Community> getCommunity(String accessToken, String communityId) async {
    final json = await _sendJson(
      'GET',
      '/communities/${Uri.encodeComponent(communityId)}',
      accessToken: accessToken,
    );
    return Community.fromJson(json);
  }

  @override
  Future<Community> createCommunity(
    String accessToken, {
    required String name,
    required String description,
    required String category,
    String? avatarUrl,
  }) async {
    final json = await _sendJson(
      'POST',
      '/communities',
      accessToken: accessToken,
      body: {
        'name': name,
        'description': description,
        'category': category,
        if (avatarUrl != null && avatarUrl.isNotEmpty) 'avatarUrl': avatarUrl,
      },
    );
    return Community.fromJson(json);
  }

  @override
  Future<Community> updateCommunity(
    String accessToken,
    String communityId, {
    String? name,
    String? description,
    String? category,
    String? avatarUrl,
  }) async {
    final json = await _sendJson(
      'PATCH',
      '/communities/${Uri.encodeComponent(communityId)}',
      accessToken: accessToken,
      body: {
        if (name != null) 'name': name,
        if (description != null) 'description': description,
        if (category != null) 'category': category,
        if (avatarUrl != null) 'avatarUrl': avatarUrl,
      },
    );
    return Community.fromJson(json);
  }

  @override
  Future<CommunityJoinRequest> requestToJoin(
    String accessToken,
    String communityId,
  ) async {
    final json = await _sendJson(
      'POST',
      '/communities/${Uri.encodeComponent(communityId)}/join-requests',
      accessToken: accessToken,
      body: const <String, dynamic>{},
    );
    return CommunityJoinRequest.fromJson(json);
  }

  @override
  Future<List<CommunityJoinRequest>> getJoinRequests(
    String accessToken,
    String communityId, {
    String status = 'pending',
  }) async {
    final json = await _sendJson(
      'GET',
      '/communities/${Uri.encodeComponent(communityId)}/join-requests',
      accessToken: accessToken,
      query: {'status': status},
    );
    final rawItems = (json['items'] ?? const <dynamic>[]) as List<dynamic>;
    return rawItems
        .whereType<Map<String, dynamic>>()
        .map(CommunityJoinRequest.fromJson)
        .toList();
  }

  @override
  Future<CommunityJoinRequest> approveRequest(
    String accessToken,
    String requestId,
  ) async {
    final json = await _sendJson(
      'POST',
      '/communities/join-requests/${Uri.encodeComponent(requestId)}/approve',
      accessToken: accessToken,
      body: const <String, dynamic>{},
    );
    return CommunityJoinRequest.fromJson(json);
  }

  @override
  Future<CommunityJoinRequest> rejectRequest(
    String accessToken,
    String requestId,
  ) async {
    final json = await _sendJson(
      'POST',
      '/communities/join-requests/${Uri.encodeComponent(requestId)}/reject',
      accessToken: accessToken,
      body: const <String, dynamic>{},
    );
    return CommunityJoinRequest.fromJson(json);
  }

  @override
  Future<void> removeMember(
    String accessToken,
    String communityId,
    String userId,
  ) async {
    await _sendJson(
      'DELETE',
      '/communities/${Uri.encodeComponent(communityId)}/members/${Uri.encodeComponent(userId)}',
      accessToken: accessToken,
    );
  }

  @override
  Future<Community> updateMemberRole(
    String accessToken,
    String communityId,
    String userId,
    String role,
  ) async {
    final json = await _sendJson(
      'PATCH',
      '/communities/${Uri.encodeComponent(communityId)}/members/${Uri.encodeComponent(userId)}/role',
      accessToken: accessToken,
      body: {'role': role},
    );
    return Community.fromJson(json);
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
      'COMMUNITY_NOT_FOUND' ||
      'COMMUNITY_REQUEST_NOT_FOUND' =>
        AuthError.notFound,
      _ => switch (status) {
          401 => AuthError.sessionExpired,
          404 => AuthError.notFound,
          _ => AuthError.unknown,
        },
    };
  }
}
