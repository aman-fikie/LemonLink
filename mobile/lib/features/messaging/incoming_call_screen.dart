import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/widgets/widgets.dart';
import '../../l10n/generated/app_localizations.dart';
import 'application/calls_controller.dart';
import 'application/calls_error_text.dart';

class IncomingCallScreen extends ConsumerStatefulWidget {
  const IncomingCallScreen({super.key, required this.callId});

  final String callId;

  @override
  ConsumerState<IncomingCallScreen> createState() => _IncomingCallScreenState();
}

class _IncomingCallScreenState extends ConsumerState<IncomingCallScreen> {
  bool _busy = false;

  Future<void> _accept() async {
    if (_busy) {
      return;
    }
    setState(() => _busy = true);
    final accepted = await ref
        .read(callControllerProvider.notifier)
        .acceptIncoming(widget.callId);
    if (!mounted) {
      return;
    }
    if (accepted) {
      final target = '/calls/${widget.callId}';
      if (context.canPop()) {
        context.pushReplacement(target);
      } else {
        context.push(target);
      }
      return;
    }
    setState(() => _busy = false);
  }

  Future<void> _decline() async {
    if (_busy) {
      return;
    }
    setState(() => _busy = true);
    await ref
        .read(callControllerProvider.notifier)
        .declineIncoming(widget.callId);
    if (!mounted) {
      return;
    }
    if (context.canPop()) {
      context.pop();
    } else {
      context.go('/home');
    }
  }

  void _close() {
    if (context.canPop()) {
      context.pop();
    } else {
      context.go('/home');
    }
  }

  String? _terminalText(AppLocalizations l10n, CallState state) {
    return switch (state.phase) {
      CallPhase.failed => callErrorMessage(l10n, state.error),
      CallPhase.missed => l10n.callMissed,
      CallPhase.declined => l10n.callDeclined,
      CallPhase.ended => l10n.callEndedMessage,
      CallPhase.busy => l10n.callBusy,
      _ => null,
    };
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final scheme = Theme.of(context).colorScheme;
    final state = ref.watch(callControllerProvider);
    final call = state.call;
    final callMatches = call?.id == widget.callId;
    final isRinging = state.phase == CallPhase.ringing;
    final isTerminal = state.isTerminal ||
        (state.phase != CallPhase.idle &&
            state.phase != CallPhase.ringing &&
            state.phase != CallPhase.connecting &&
            state.phase != CallPhase.active);
    final terminalText = _terminalText(l10n, state);
    final peerName = state.peerName;

    return AppScaffold(
      scrollable: false,
      body: Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              if (callMatches && state.phase == CallPhase.connecting)
                const Padding(
                  padding: EdgeInsets.only(bottom: 16),
                  child: AppSpinner(size: 32),
                ),
              Text(
                call?.isVideo == true
                    ? l10n.incomingVideoCall
                    : l10n.incomingAudioCall,
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.headlineSmall,
              ),
              if (peerName != null && peerName.isNotEmpty) ...[
                const SizedBox(height: 8),
                Text(
                  peerName,
                  textAlign: TextAlign.center,
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(
                        color: scheme.primary,
                        fontWeight: FontWeight.w700,
                      ),
                ),
              ],
              if (state.phase == CallPhase.failed) ...[
                const SizedBox(height: 16),
                AppMessageBanner(
                  message: callErrorMessage(l10n, state.error),
                ),
              ] else if (terminalText != null) ...[
                const SizedBox(height: 16),
                Text(
                  terminalText,
                  textAlign: TextAlign.center,
                  style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                        color: scheme.onSurfaceVariant,
                      ),
                ),
              ],
              const SizedBox(height: 28),
              if (isTerminal)
                AppButton(
                  label: l10n.callCloseButton,
                  isExpanded: false,
                  onPressed: _close,
                )
              else if (isRinging || state.phase == CallPhase.connecting) ...[
                Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    IconButton.filled(
                      onPressed: _busy ? null : _decline,
                      tooltip: l10n.declineCallButton,
                      icon: const Icon(Icons.call_end_rounded),
                      style: IconButton.styleFrom(
                        backgroundColor: scheme.error,
                        foregroundColor: scheme.onError,
                      ),
                    ),
                    const SizedBox(width: 48),
                    IconButton.filled(
                      onPressed: _busy || !isRinging ? null : _accept,
                      tooltip: l10n.acceptCallButton,
                      icon: _busy
                          ? AppSpinner(size: 20, color: scheme.onPrimary)
                          : const Icon(Icons.call_rounded),
                      style: IconButton.styleFrom(
                        backgroundColor: scheme.primary,
                        foregroundColor: scheme.onPrimary,
                      ),
                    ),
                  ],
                ),
                if (state.phase == CallPhase.connecting) ...[
                  const SizedBox(height: 16),
                  Text(
                    l10n.callConnecting,
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          color: scheme.onSurfaceVariant,
                        ),
                  ),
                ],
              ],
            ],
          ),
        ),
      ),
    );
  }
}
