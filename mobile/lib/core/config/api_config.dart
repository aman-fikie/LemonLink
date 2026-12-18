/// API connection settings.
///
/// The base URL can be set at build time:
///   flutter run --dart-define=API_BASE_URL=http://192.168.1.10:3000/api/v1
///
/// Defaults:
/// - Desktop/web preview: http://localhost:3000/api/v1
/// - Android emulator: use http://10.0.2.2:3000/api/v1
/// - Physical device: use the host machine's LAN address.
abstract final class ApiConfig {
  static const String baseUrl = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: 'http://localhost:3000/api/v1',
  );

  /// Origin used by the Socket.IO client (scheme, host, and port only).
  /// The gateway listens on the default `/socket.io/` path.
  static String get socketUrl {
    final base = Uri.parse(baseUrl);
    return base.replace(path: '', query: null, fragment: null).toString();
  }

  /// Resolve a relative media path such as `/media/avatars/x.png` against
  /// the API origin. Absolute URLs are returned unchanged.
  static String? resolveMediaUrl(String? path) {
    if (path == null || path.isEmpty) {
      return null;
    }
    if (path.startsWith('http://') || path.startsWith('https://')) {
      return path;
    }
    final base = Uri.parse(baseUrl);
    return base.replace(path: path, query: '').toString();
  }
}
