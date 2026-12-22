import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/widgets/widgets.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../../messaging/application/messaging_error_text.dart';
import '../../messaging/application/open_chat.dart';

/// Primary "Send Message" action shown on a connected user's profile.
/// It opens the existing direct conversation, or the same one again when it
/// already exists. The backend enforces connection and block rules.
class SendMessageButton extends ConsumerStatefulWidget {
  const SendMessageButton({super.key, required this.userId});

  final String userId;

  @override
  ConsumerState<SendMessageButton> createState() => _SendMessageButtonState();
}

class _SendMessageButtonState extends ConsumerState<SendMessageButton> {
  bool _opening = false;

  Future<void> _open() async {
    if (_opening) {
      return;
    }
    setState(() => _opening = true);
    try {
      final conversation = await openDirectChatWith(ref, widget.userId);
      if (!mounted) {
        return;
      }
      setState(() => _opening = false);
      await context.push('/chats/${conversation.id}');
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() => _opening = false);
      final l10n = AppLocalizations.of(context);
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(
          SnackBar(content: Text(messagingErrorMessage(l10n, error))),
        );
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return AppButton(
      label: l10n.profileMessageButton,
      icon: Icons.chat_bubble_outline_rounded,
      isLoading: _opening,
      onPressed: _opening ? null : _open,
    );
  }
}
