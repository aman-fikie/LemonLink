import 'package:material_ui/material_ui.dart';

@immutable
class DiscoveryProfile {
  const DiscoveryProfile({
    required this.id,
    required this.username,
    required this.displayName,
    this.bio,
    this.avatarUrl,
    this.coverUrl,
  });

  final String id;
  final String username;
  final String displayName;
  final String? bio;
  final String? avatarUrl;
  final String? coverUrl;

  factory DiscoveryProfile.fromJson(Map<String, dynamic> json) {
    return DiscoveryProfile(
      id: json['id'] as String,
      username: json['username'] as String,
      displayName: (json['displayName'] as String?) ?? '',
      bio: json['bio'] as String?,
      avatarUrl: json['avatarUrl'] as String?,
      coverUrl: json['coverUrl'] as String?,
    );
  }
}

@immutable
class MyQrCode {
  const MyQrCode({
    required this.payload,
    required this.username,
    required this.profileUrl,
  });

  final String payload;
  final String username;
  final String profileUrl;

  factory MyQrCode.fromJson(Map<String, dynamic> json) {
    return MyQrCode(
      payload: json['payload'] as String,
      username: json['username'] as String,
      profileUrl: json['profileUrl'] as String,
    );
  }
}

/// Result of parsing a scanned QR payload.
@immutable
class QrScanResult {
  const QrScanResult._(this.username, this.isValid);

  const QrScanResult.valid(String username)
      : this._(username, true);

  const QrScanResult.invalid() : this._(null, false);

  final String? username;
  final bool isValid;
}

final RegExp _usernamePattern = RegExp(r'^[a-zA-Z0-9_]{3,20}$');

/// Parse a scanned QR payload into a LEMONLINK username. Accepts the safe
/// `lemonlink://profile/<username>` payload produced by the backend, a web
/// profile URL containing `/profile/<username>`, or a bare username.
QrScanResult parseQrPayload(String? raw) {
  if (raw == null) {
    return const QrScanResult.invalid();
  }
  final value = raw.trim();
  if (value.isEmpty) {
    return const QrScanResult.invalid();
  }

  String? username;
  final uri = Uri.tryParse(value);
  if (uri != null && uri.hasScheme) {
    if (uri.scheme == 'lemonlink' && uri.host == 'profile') {
      if (uri.pathSegments.isNotEmpty) {
        username = uri.pathSegments.first;
      }
    } else {
      final index = uri.pathSegments.indexOf('profile');
      if (index >= 0 && index + 1 < uri.pathSegments.length) {
        username = uri.pathSegments[index + 1];
      }
    }
  } else if (!value.contains('/') && !value.contains(':')) {
    username = value;
  }

  if (username == null || !_usernamePattern.hasMatch(username)) {
    return const QrScanResult.invalid();
  }
  return QrScanResult.valid(username);
}
