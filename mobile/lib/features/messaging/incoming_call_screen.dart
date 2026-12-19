import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/widgets/widgets.dart';
import '../../l10n/generated/app_localizations.dart';
import 'application/calls_controller.dart';
import 'application/calls_error_text.dart';

class IncomingCallScreen extends ConsumerWidget {
  const IncomingCallScreen({super.key, required this.callId});

  final String callId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final scheme = Theme.of(context).colorScheme;
    final controller = ref.read(callControllerProvider.notifier);
    final state = ref.watch(callControllerProvider);
    final call = state.call;

    return AppScaffold(
      scrollable: false,
      body: Center(
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Text(
              call?.isVideo == true
                  ? l10n.incomingVideoCall
                  : l10n.incomingAudioCall,
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.headlineSmall,
            ),
            if (state.phase == CallPhase.failed) ...[
              const SizedBox(height: 16),
              AppMessageBanner(
                message: callErrorMessage(l10n, state.error),
              ),
            ],
            const SizedBox(height: 24),
            Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                IconButton.filled(
                  onPressed: () => controller.declineIncoming(callId),
                  tooltip: l10n.declineCallButton,
                  icon: const Icon(Icons.call_end_rounded),
                  style: IconButton.styleFrom(
                    backgroundColor: scheme.error,
                    foregroundColor: scheme.onError,
                  ),
                ),
                const SizedBox(width: 48),
                IconButton.filled(
                  onPressed: () => controller.acceptIncoming(callId),
                  tooltip: l10n.acceptCallButton,
                  icon: const Icon(Icons.call_rounded),
                  style: IconButton.styleFrom(
                    backgroundColor: scheme.primary,
                    foregroundColor: scheme.onPrimary,
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
