import 'package:material_ui/material_ui.dart';

/// Local call setup/signaling failure with a stable code for localization.
class CallException implements Exception {
  const CallException(this.code, [this.message]);

  final String code;
  final String? message;

  @override
  String toString() => 'CallException($code${message == null ? '' : ': $message'})';
}

@immutable
class CallInfo {
  const CallInfo({
    required this.id,
    required this.callerId,
    required this.calleeId,
    required this.type,
    required this.status,
    required this.startedAt,
    this.answeredAt,
    this.endedAt,
    this.endedBy,
  });

  final String id;
  final String callerId;
  final String calleeId;
  final String type;
  final String status;
  final String startedAt;
  final String? answeredAt;
  final String? endedAt;
  final String? endedBy;

  bool get isVideo => type == 'video';

  factory CallInfo.fromJson(Map<String, dynamic> json) {
    return CallInfo(
      id: json['id'] as String,
      callerId: json['callerId'] as String,
      calleeId: json['calleeId'] as String,
      type: (json['type'] as String?) ?? 'audio',
      status: (json['status'] as String?) ?? 'ringing',
      startedAt: (json['startedAt'] as String?) ?? '',
      answeredAt: json['answeredAt'] as String?,
      endedAt: json['endedAt'] as String?,
      endedBy: json['endedBy'] as String?,
    );
  }
}

@immutable
class IceServerInfo {
  const IceServerInfo({
    required this.urls,
    this.username,
    this.credential,
  });

  final dynamic urls;
  final String? username;
  final String? credential;

  factory IceServerInfo.fromJson(Map<String, dynamic> json) {
    return IceServerInfo(
      urls: json['urls'],
      username: json['username'] as String?,
      credential: json['credential'] as String?,
    );
  }
}

@immutable
class TurnCredentials {
  const TurnCredentials({required this.iceServers});

  final List<IceServerInfo> iceServers;

  factory TurnCredentials.fromJson(Map<String, dynamic> json) {
    final raw = json['iceServers'];
    return TurnCredentials(
      iceServers: raw is List
          ? raw
              .whereType<Map<String, dynamic>>()
              .map(IceServerInfo.fromJson)
              .toList()
          : const [],
    );
  }
}