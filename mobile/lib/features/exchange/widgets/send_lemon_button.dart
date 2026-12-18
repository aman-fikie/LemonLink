import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/theme/app_semantic_colors.dart';
import '../../../core/widgets/widgets.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../application/exchange_controller.dart';
import '../application/exchange_error_text.dart';

/// "Send a Lemon" action for another user's public profile.
///
/// Opens a bottom sheet with an optional short greeting. Sending never
/// creates a connection; the server accepts only one pending request per pair
/// and rejects blocked, connected, and self targets.
class SendLemonButton extends ConsumerWidget {
  const SendLemonButton({
    super.key,
    required this.recipientId,
    required this.recipientName,
  });

  final String recipientId;
  final String recipientName;

  Future<void> _openSheet(BuildContext context) async {
    final l10n = AppLocalizations.of(context);
    final sent = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => _SendLemonSheet(
        recipientId: recipientId,
        recipientName: recipientName,
      ),
    );
    if (sent == true && context.mounted) {
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(SnackBar(content: Text(l10n.lemonSentSuccess)));
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    return AppButton(
      label: l10n.sendLemonButton,
      icon: Icons.eco_rounded,
      onPressed: () => _openSheet(context),
    );
  }
}

class _SendLemonSheet extends ConsumerStatefulWidget {
  const _SendLemonSheet({
    required this.recipientId,
    required this.recipientName,
  });

  final String recipientId;
  final String recipientName;

  @override
  ConsumerState<_SendLemonSheet> createState() => _SendLemonSheetState();
}

class _SendLemonSheetState extends ConsumerState<_SendLemonSheet> {
  final _messageController = TextEditingController();
  bool _sending = false;
  Object? _error;

  @override
  void dispose() {
    _messageController.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    setState(() {
      _sending = true;
      _error = null;
    });
    final error = await ref
        .read(exchangeControllerProvider.notifier)
        .sendLemon(
          recipientId: widget.recipientId,
          message: _messageController.text,
        );
    if (!mounted) {
      return;
    }
    if (error != null) {
      setState(() {
        _sending = false;
        _error = error;
      });
      return;
    }
    Navigator.of(context).pop(true);
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final colors = context.appColors;
    final bottomInset = MediaQuery.of(context).viewInsets.bottom;

    return SafeArea(
      top: false,
      child: Padding(
        padding: EdgeInsets.fromLTRB(20, 4, 20, 16 + bottomInset),
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              AppHeadline(
                title: l10n.sendLemonTitle(widget.recipientName),
                subtitle: l10n.sendLemonHelp,
              ),
              const SizedBox(height: 16),
              AppTextField(
                controller: _messageController,
                label: l10n.sendLemonMessageHint,
                hintText: l10n.sendLemonMessagePlaceholder,
                maxLines: 3,
                maxLength: 300,
                enabled: !_sending,
              ),
              if (_error != null) ...[
                const SizedBox(height: 12),
                AppMessageBanner(
                  message: exchangeErrorMessage(l10n, _error),
                ),
              ],
              const SizedBox(height: 16),
              Row(
                children: [
                  Expanded(
                    child: AppButton(
                      label: l10n.cancelDialogButton,
                      variant: AppButtonVariant.secondary,
                      onPressed: _sending
                          ? null
                          : () => Navigator.of(context).pop(false),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: AppButton(
                      label: l10n.sendLemonSubmit,
                      isLoading: _sending,
                      onPressed: _sending ? null : _submit,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              Text(
                l10n.lemonSentSuccess,
                textAlign: TextAlign.center,
                style: theme.textTheme.bodySmall?.copyWith(
                  color: colors.onChipBackground,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
