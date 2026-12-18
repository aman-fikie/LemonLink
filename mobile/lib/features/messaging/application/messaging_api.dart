import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

import '../../../core/config/api_config.dart';
import '../../auth/application/auth_api.dart';
import '../../auth/application/auth_models.dart';
import 'messaging_models.dart';

/// REST client for private conversations and messages. Session handling is
/// done by [AuthController.withAccessToken].
abstract class MessagingApi {
  Future<ConversationPage> getConversations(
    String accessToken, {
    int limit = 20,
    String? cursor,
  });

  Future<Conversation> openDirectConversation(
    String accessToken,
    String userId,
  );

  Future<Conversation> getConversation(
    String accessToken,
    String conversationId,
  );

  Future<MessagePage> getMessages(
    String accessToken,
    String conversationId, {
    int limit = 30,
    String? cursor,
  });

  Future<ChatMessage> sendMessage(
    String accessToken,
    String conversationId, {
    required String body,
    String? clientEventId,
  });

  Future<ReadReceipt> markRead(
    String accessToken,
    String conversationId, {
    String? lastReadMessageId,
  });

  Future<ChatMessage> deleteMessage(String accessToken, String messageId);
}

class HttpMessagingApi implements MessagingApi {
  HttpMessagingApi({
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
  Future<ConversationPage> getConversations(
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
      '/conversations',
      accessToken: accessToken,
      query: params,
    );
    return ConversationPage.fromJson(json);
  }

  @override
  Future<Conversation> openDirectConversation(
    String accessToken,
    String userId,
  ) async {
    final json = await _sendJson(
      'POST',
      '/conversations/direct',
      accessToken: accessToken,
      body: {'userId': userId},
    );
    return Conversation.fromJson(json);
  }

  @override
  Future<Conversation> getConversation(
    String accessToken,
    String conversationId,
  ) async {
    final json = await _sendJson(
      'GET',
      '/conversations/${Uri.encodeComponent(conversationId)}',
      accessToken: accessToken,
    );
    return Conversation.fromJson(json);
  }

  @override
  Future<MessagePage> getMessages(
    String accessToken,
    String conversationId, {
    int limit = 30,
    String? cursor,
  }) async {
    final params = <String, String>{'limit': '$limit'};
    if (cursor != null && cursor.isNotEmpty) {
      params['cursor'] = cursor;
    }
    final json = await _sendJson(
      'GET',
      '/conversations/${Uri.encodeComponent(conversationId)}/messages',
      accessToken: accessToken,
      query: params,
    );
    return MessagePage.fromJson(json);
  }

  @override
  Future<ChatMessage> sendMessage(
    String accessToken,
    String conversationId, {
    required String body,
    String? clientEventId,
  }) async {
    final json = await _sendJson(
      'POST',
      '/conversations/${Uri.encodeComponent(conversationId)}/messages',
      accessToken: accessToken,
      body: {
        'body': body,
        if (clientEventId != null && clientEventId.isNotEmpty)
          'clientEventId': clientEventId,
      },
    );
    return ChatMessage.fromJson(json);
  }

  @override
  Future<ReadReceipt> markRead(
    String accessToken,
    String conversationId, {
    String? lastReadMessageId,
  }) async {
    final json = await _sendJson(
      'PATCH',
      '/conversations/${Uri.encodeComponent(conversationId)}/read',
      accessToken: accessToken,
      body: {
        if (lastReadMessageId != null && lastReadMessageId.isNotEmpty)
          'lastReadMessageId': lastReadMessageId,
      },
    );
    return ReadReceipt.fromJson(json);
  }

  @override
  Future<ChatMessage> deleteMessage(
    String accessToken,
    String messageId,
  ) async {
    final json = await _sendJson(
      'DELETE',
      '/messages/${Uri.encodeComponent(messageId)}',
      accessToken: accessToken,
    );
    return ChatMessage.fromJson(json);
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
