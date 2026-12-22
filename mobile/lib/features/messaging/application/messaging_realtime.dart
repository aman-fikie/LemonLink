import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../auth/application/auth_controller.dart';
import 'realtime_client.dart';

/// Shared realtime client. Override in tests with a fake.
final realtimeClientProvider = Provider<MessagingRealtimeClient>((ref) {
  final client = SocketIoMessagingRealtimeClient();
  ref.onDispose(client.dispose);
  return client;
});

/// One shared connection per app session. Screens call [ensureConnected]
/// before listening to [events]; REST loads still work when the socket is
/// down, and the UI shows a reconnecting banner.
final messagingRealtimeProvider = Provider<MessagingRealtimeManager>((ref) {
  return MessagingRealtimeManager(
    ref.watch(realtimeClientProvider),
    ref.watch(authControllerProvider.notifier),
  );
});

class MessagingRealtimeManager {
  MessagingRealtimeManager(this.client, this._auth);

  final MessagingRealtimeClient client;
  final AuthController _auth;
  Future<void>? _inFlight;
  bool _reconnecting = false;

  Stream<RealtimeEvent> get events => client.events;

  bool get isConnected => client.isConnected;

  Future<void> ensureConnected() {
    if (client.isConnected) {
      return Future<void>.value();
    }
    final inFlight = _inFlight;
    if (inFlight != null) {
      return inFlight;
    }
    final future = _connect();
    _inFlight = future;
    return future.whenComplete(() {
      if (identical(_inFlight, future)) {
        _inFlight = null;
      }
    });
  }

  /// Drop the current socket and connect again with a fresh access token.
  Future<void> reconnect() async {
    if (_reconnecting) {
      return;
    }
    _reconnecting = true;
    try {
      _inFlight = null;
      client.disconnect();
      await ensureConnected();
    } finally {
      _reconnecting = false;
    }
  }

  /// Close the socket, for example on logout.
  void disconnect() {
    _inFlight = null;
    client.disconnect();
  }

  Future<void> _connect() async {
    try {
      await _auth.withAccessToken((token) async {
        await client.connect(token);
      });
    } catch (_) {
      // Connection failures are reflected by the realtime connection events.
      // Screens keep working over REST and show the reconnect banner.
    }
  }
}
