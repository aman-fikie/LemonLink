import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

import '../../../core/config/api_config.dart';
import '../../auth/application/auth_api.dart';
import '../../auth/application/auth_models.dart';
import 'moderation_models.dart';

/// REST client for blocking, reporting, and platform moderation endpoints.
/// Session handling is done by [AuthController.withAccessToken].
abstract class ModerationApi {
  Future<BlockedUserPage> getBlockedUsers(
    String accessToken, {
    String? cursor,
    int limit = 20,
  });

  Future<void> blockUser(String accessToken, String userId);

  Future<void> unblockUser(String accessToken, String userId);

  Future<ModerationReport> submitReport(
    String accessToken, {
    required ReportTargetType targetType,
    required String targetId,
    required ReportReason reason,
    String? details,
  });

  Future<ModerationReportPage> getMyReports(
    String accessToken, {
    ReportStatus? status,
    ReportTargetType? targetType,
    String? cursor,
    int limit = 20,
  });

  Future<ModerationReport> getMyReport(String accessToken, String reportId);

  Future<ModerationReportPage> getModerationReports(
    String accessToken, {
    ReportStatus? status,
    ReportTargetType? targetType,
    String? cursor,
    int limit = 20,
  });

  Future<ModerationReport> getModerationReport(
    String accessToken,
    String reportId,
  );

  Future<ModerationReport> updateReport(
    String accessToken,
    String reportId, {
    ReportStatus? status,
    ModerationAction? action,
    String? note,
  });
}

class HttpModerationApi implements ModerationApi {
  HttpModerationApi({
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
  Future<BlockedUserPage> getBlockedUsers(
    String accessToken, {
    String? cursor,
    int limit = 20,
  }) async {
    final json = await _sendJson(
      'GET',
      '/blocks',
      accessToken: accessToken,
      query: {
        'limit': '$limit',
        if (cursor != null && cursor.isNotEmpty) 'cursor': cursor,
      },
    );
    return BlockedUserPage.fromJson(json);
  }

  @override
  Future<void> blockUser(String accessToken, String userId) async {
    await _sendJson(
      'POST',
      '/blocks',
      accessToken: accessToken,
      body: {'userId': userId},
    );
  }

  @override
  Future<void> unblockUser(String accessToken, String userId) async {
    await _sendJson(
      'DELETE',
      '/blocks/${Uri.encodeComponent(userId)}',
      accessToken: accessToken,
    );
  }

  @override
  Future<ModerationReport> submitReport(
    String accessToken, {
    required ReportTargetType targetType,
    required String targetId,
    required ReportReason reason,
    String? details,
  }) async {
    final json = await _sendJson(
      'POST',
      '/reports',
      accessToken: accessToken,
      body: {
        'targetType': targetType.wire,
        'targetId': targetId,
        'reason': reason.wire,
        if (details != null && details.trim().isNotEmpty)
          'details': details.trim(),
      },
    );
    return ModerationReport.fromJson(json);
  }

  @override
  Future<ModerationReportPage> getMyReports(
    String accessToken, {
    ReportStatus? status,
    ReportTargetType? targetType,
    String? cursor,
    int limit = 20,
  }) async {
    final json = await _sendJson(
      'GET',
      '/reports',
      accessToken: accessToken,
      query: _reportQuery(
        status: status,
        targetType: targetType,
        cursor: cursor,
        limit: limit,
      ),
    );
    return ModerationReportPage.fromJson(json);
  }

  @override
  Future<ModerationReport> getMyReport(
    String accessToken,
    String reportId,
  ) async {
    final json = await _sendJson(
      'GET',
      '/reports/${Uri.encodeComponent(reportId)}',
      accessToken: accessToken,
    );
    return ModerationReport.fromJson(json);
  }

  @override
  Future<ModerationReportPage> getModerationReports(
    String accessToken, {
    ReportStatus? status,
    ReportTargetType? targetType,
    String? cursor,
    int limit = 20,
  }) async {
    final json = await _sendJson(
      'GET',
      '/moderation/reports',
      accessToken: accessToken,
      query: _reportQuery(
        status: status,
        targetType: targetType,
        cursor: cursor,
        limit: limit,
      ),
    );
    return ModerationReportPage.fromJson(json);
  }

  @override
  Future<ModerationReport> getModerationReport(
    String accessToken,
    String reportId,
  ) async {
    final json = await _sendJson(
      'GET',
      '/moderation/reports/${Uri.encodeComponent(reportId)}',
      accessToken: accessToken,
    );
    return ModerationReport.fromJson(json);
  }

  @override
  Future<ModerationReport> updateReport(
    String accessToken,
    String reportId, {
    ReportStatus? status,
    ModerationAction? action,
    String? note,
  }) async {
    final json = await _sendJson(
      'PATCH',
      '/moderation/reports/${Uri.encodeComponent(reportId)}',
      accessToken: accessToken,
      body: {
        if (status != null) 'status': status.wire,
        if (action != null) 'action': action.wire,
        if (note != null && note.trim().isNotEmpty) 'note': note.trim(),
      },
    );
    return ModerationReport.fromJson(json);
  }

  Map<String, String> _reportQuery({
    ReportStatus? status,
    ReportTargetType? targetType,
    String? cursor,
    required int limit,
  }) {
    return {
      'limit': '$limit',
      if (status != null) 'status': status.wire,
      if (targetType != null) 'targetType': targetType.wire,
      if (cursor != null && cursor.isNotEmpty) 'cursor': cursor,
    };
  }

  Future<Map<String, dynamic>> _sendJson(
    String method,
    String path, {
    required String accessToken,
    Map<String, String>? query,
    Map<String, dynamic>? body,
  }) async {
    final uri = Uri.parse('$_baseUrl$path').replace(
      queryParameters: query == null || query.isEmpty ? null : query,
    );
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
    final message = decoded?['message'];
    throw AuthApiException(
      _mapErrorCode(response.statusCode, code is String ? code : null),
      code: code is String ? code : null,
      message: message is String
          ? message
          : message is List
              ? message.join(', ')
              : null,
    );
  }

  AuthError _mapErrorCode(int status, String? code) {
    if (status == 401 || code == 'UNAUTHORIZED' || code == 'TOKEN_EXPIRED') {
      return AuthError.sessionExpired;
    }
    if (status == 400 || status == 422 || code == 'VALIDATION_ERROR') {
      return AuthError.validation;
    }
    if (status == 404 || code == 'NOT_FOUND') {
      return AuthError.notFound;
    }
    return AuthError.unknown;
  }
}
