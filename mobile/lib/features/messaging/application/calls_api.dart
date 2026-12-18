import 'dart:convert';

import 'package:http/http.dart' as http;

import '../../../core/config/api_config.dart';
import 'calls_models.dart';

abstract class CallsApi {
  Future<CallInfo> createCall(
    String accessToken, {
    required String calleeId,
    required String type,
  });

  Future<CallInfo> getCall(String accessToken, String callId);

  Future<TurnCredentials> getTurnCredentials(String accessToken);

  Future<CallInfo> acceptCall(String accessToken, String callId);

  Future<CallInfo> declineCall(String accessToken, String callId);

  Future<CallInfo> cancelCall(String accessToken, String callId);

  Future<CallInfo> endCall(
    String accessToken,
    String callId, {
    String reason = 'ended',
  });

  Future<CallInfo> failCall(String accessToken, String callId);
}

class HttpCallsApi implements CallsApi {
  HttpCallsApi({http.Client? client}) : _client = client ?? http.Client();

  final http.Client _client;

  Map<String, String> _headers(String token) => {
        'Authorization': 'Bearer $token',
        'Content-Type': 'application/json',
      };

  Future<Map<String, dynamic>> _decode(http.Response response) async {
    final body = response.body.isEmpty
        ? <String, dynamic>{}
        : jsonDecode(response.body) as Map<String, dynamic>;
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw Exception(
        (body['message'] as String?) ?? response.reasonPhrase ?? 'Request failed',
      );
    }
    return body;
  }

  @override
  Future<CallInfo> createCall(
    String accessToken, {
    required String calleeId,
    required String type,
  }) async {
    final response = await _client.post(
      Uri.parse('${ApiConfig.baseUrl}/calls'),
      headers: _headers(accessToken),
      body: jsonEncode({'calleeId': calleeId, 'type': type}),
    );
    final body = await _decode(response);
    return CallInfo.fromJson(body);
  }

  @override
  Future<CallInfo> getCall(String accessToken, String callId) async {
    final response = await _client.get(
      Uri.parse('${ApiConfig.baseUrl}/calls/$callId'),
      headers: _headers(accessToken),
    );
    final body = await _decode(response);
    return CallInfo.fromJson(body);
  }

  @override
  Future<TurnCredentials> getTurnCredentials(String accessToken) async {
    final response = await _client.get(
      Uri.parse('${ApiConfig.baseUrl}/calls/turn-credentials'),
      headers: _headers(accessToken),
    );
    final body = await _decode(response);
    return TurnCredentials.fromJson(body);
  }

  @override
  Future<CallInfo> acceptCall(String accessToken, String callId) async {
    final response = await _client.post(
      Uri.parse('${ApiConfig.baseUrl}/calls/$callId/accept'),
      headers: _headers(accessToken),
    );
    final body = await _decode(response);
    return CallInfo.fromJson(body);
  }

  @override
  Future<CallInfo> declineCall(String accessToken, String callId) async {
    final response = await _client.post(
      Uri.parse('${ApiConfig.baseUrl}/calls/$callId/decline'),
      headers: _headers(accessToken),
    );
    final body = await _decode(response);
    return CallInfo.fromJson(body);
  }

  @override
  Future<CallInfo> cancelCall(String accessToken, String callId) async {
    final response = await _client.post(
      Uri.parse('${ApiConfig.baseUrl}/calls/$callId/cancel'),
      headers: _headers(accessToken),
    );
    final body = await _decode(response);
    return CallInfo.fromJson(body);
  }

  @override
  Future<CallInfo> endCall(
    String accessToken,
    String callId, {
    String reason = 'ended',
  }) async {
    final response = await _client.post(
      Uri.parse('${ApiConfig.baseUrl}/calls/$callId/end'),
      headers: _headers(accessToken),
      body: jsonEncode({'reason': reason}),
    );
    final body = await _decode(response);
    return CallInfo.fromJson(body);
  }

  @override
  Future<CallInfo> failCall(String accessToken, String callId) async {
    final response = await _client.post(
      Uri.parse('${ApiConfig.baseUrl}/calls/$callId/failed'),
      headers: _headers(accessToken),
    );
    final body = await _decode(response);
    return CallInfo.fromJson(body);
  }
}