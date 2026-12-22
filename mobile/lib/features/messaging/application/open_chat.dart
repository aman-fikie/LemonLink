import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../auth/application/auth_controller.dart';
import 'messaging_controller.dart';
import 'messaging_models.dart';

/// Opens or retrieves the direct conversation with a connection through the
/// real API. The backend returns the existing conversation when one already
/// exists, so repeated taps never create duplicates.
Future<Conversation> openDirectChatWith(WidgetRef ref, String userId) {
  final auth = ref.read(authControllerProvider.notifier);
  final api = ref.read(messagingApiProvider);
  return auth.withAccessToken(
    (token) => api.openDirectConversation(token, userId),
  );
}
