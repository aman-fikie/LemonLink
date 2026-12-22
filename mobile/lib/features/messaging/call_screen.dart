import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';
import 'package:go_router/go_router.dart';

import '../../core/widgets/widgets.dart';
import '../../l10n/generated/app_localizations.dart';
import 'application/calls_controller.dart';
import 'application/calls_error_text.dart';

class CallScreen extends ConsumerStatefulWidget {
  const CallScreen({super.key, required this.callId});

  final String callId;

  @override
  ConsumerState<CallScreen> createState() => _CallScreenState();
}

class _CallScreenState extends ConsumerState<CallScreen> {
  Timer? _timer;
  Duration _elapsed = Duration.zero;
  final RTCVideoRenderer _localRenderer = RTCVideoRenderer();
  final RTCVideoRenderer _remoteRenderer = RTCVideoRenderer();
  bool _renderersReady = false;

  @override
  void initState() {
    super.initState();
    _initRenderers();
    _timer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted &&
          ref.read(callControllerProvider).phase == CallPhase.active) {
        setState(() => _elapsed += const Duration(seconds: 1));
      }
    });
  }

  Future<void> _initRenderers() async {
    try {
      await _localRenderer.initialize();
      await _remoteRenderer.initialize();
    } catch (_) {
      // Renderers are not available on unsupported test environments.
    }
    if (!mounted) {
      return;
    }
    setState(() => _renderersReady = true);
    _syncStreams(ref.read(callControllerProvider));
  }

  void _syncStreams(CallState state) {
    if (!_renderersReady) {
      return;
    }
    if (state.localStream != _localRenderer.srcObject) {
      _localRenderer.srcObject = state.localStream;
    }
    if (state.remoteStream != _remoteRenderer.srcObject) {
      _remoteRenderer.srcObject = state.remoteStream;
    }
  }

  @override
  void dispose() {
    _timer?.cancel();
    _localRenderer.srcObject = null;
    _remoteRenderer.srcObject = null;
    _localRenderer.dispose();
    _remoteRenderer.dispose();
    super.dispose();
  }

  String _format(Duration d) {
    final m = d.inMinutes.remainder(60).toString().padLeft(2, '0');
    final s = d.inSeconds.remainder(60).toString().padLeft(2, '0');
    return '$m:$s';
  }

  String? _statusText(AppLocalizations l10n, CallState state) {
    return switch (state.phase) {
      CallPhase.ringing => l10n.callRinging,
      CallPhase.connecting => l10n.callConnecting,
      CallPhase.ended => l10n.callEndedMessage,
      CallPhase.failed => callErrorMessage(l10n, state.error),
      CallPhase.missed => l10n.callMissed,
      CallPhase.declined => l10n.callDeclined,
      CallPhase.busy => l10n.callBusy,
      CallPhase.idle || CallPhase.active => null,
    };
  }

  void _close() {
    if (context.canPop()) {
      context.pop();
    } else {
      context.go('/home');
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final scheme = Theme.of(context).colorScheme;
    final controller = ref.read(callControllerProvider.notifier);
    final state = ref.watch(callControllerProvider);
    ref.listen<CallState>(callControllerProvider, (previous, next) {
      if (previous?.phase != CallPhase.active &&
          next.phase == CallPhase.active) {
        setState(() => _elapsed = Duration.zero);
      }
    });
    _syncStreams(state);
    final statusText = _statusText(l10n, state);
    final isVideo = state.call?.isVideo == true;
    final isTerminal = state.isTerminal;
    final peerName = state.peerName;

    return PopScope(
      canPop: isTerminal,
      onPopInvokedWithResult: (didPop, result) {
        if (didPop) {
          return;
        }
        unawaited(controller.endCall());
      },
      child: AppScaffold(
        scrollable: false,
        padding: EdgeInsets.zero,
        body: Stack(
          children: [
            Positioned.fill(
              child: Container(color: scheme.surface),
            ),
            if (state.remoteStream != null &&
                _renderersReady &&
                (state.phase == CallPhase.active ||
                    state.phase == CallPhase.connecting ||
                    state.phase == CallPhase.ringing))
              Positioned.fill(
                child: RTCVideoView(
                  _remoteRenderer,
                  objectFit: RTCVideoViewObjectFit.RTCVideoViewObjectFitCover,
                ),
              )
            else if (state.phase == CallPhase.active ||
                state.phase == CallPhase.connecting)
              const Center(child: AppSpinner(size: 40)),
            if (isVideo &&
                state.localStream != null &&
                _renderersReady &&
                (state.phase == CallPhase.active ||
                    state.phase == CallPhase.connecting))
              Positioned(
                top: MediaQuery.paddingOf(context).top + 16,
                right: 16,
                width: 120,
                height: 160,
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(12),
                  child: RTCVideoView(
                    _localRenderer,
                    mirror: true,
                    objectFit:
                        RTCVideoViewObjectFit.RTCVideoViewObjectFitCover,
                  ),
                ),
              ),
            if (isTerminal)
              Positioned(
                top: MediaQuery.paddingOf(context).top + 8,
                left: 8,
                child: IconButton(
                  onPressed: _close,
                  tooltip: l10n.callCloseButton,
                  icon: const Icon(Icons.close_rounded),
                ),
              ),
            Positioned(
              bottom: 0,
              left: 0,
              right: 0,
              child: SafeArea(
                top: false,
                child: Container(
                  color: scheme.surface.withValues(alpha: 0.92),
                  padding: const EdgeInsets.fromLTRB(20, 16, 20, 20),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      if (peerName != null && peerName.isNotEmpty) ...[
                        Text(
                          peerName,
                          textAlign: TextAlign.center,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style:
                              Theme.of(context).textTheme.titleMedium?.copyWith(
                                    color: scheme.onSurface,
                                    fontWeight: FontWeight.w700,
                                  ),
                        ),
                        const SizedBox(height: 4),
                      ],
                      if (statusText != null)
                        Text(
                          statusText,
                          textAlign: TextAlign.center,
                          style:
                              Theme.of(context).textTheme.bodyMedium?.copyWith(
                                    color: state.phase == CallPhase.failed
                                        ? scheme.error
                                        : scheme.onSurface,
                                    fontWeight: FontWeight.w600,
                                  ),
                        ),
                      if (state.phase == CallPhase.active) ...[
                        Text(
                          _format(_elapsed),
                          style:
                              Theme.of(context).textTheme.titleMedium?.copyWith(
                                    color: scheme.onSurface,
                                    fontWeight: FontWeight.w700,
                                  ),
                        ),
                      ],
                      if (statusText != null || peerName != null)
                        const SizedBox(height: 12),
                      if (isTerminal)
                        AppButton(
                          label: l10n.callCloseButton,
                          onPressed: _close,
                        )
                      else
                        Row(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            IconButton.filled(
                              onPressed: controller.toggleMute,
                              tooltip: state.muted
                                  ? l10n.unmuteButton
                                  : l10n.muteButton,
                              style: IconButton.styleFrom(
                                backgroundColor:
                                    scheme.surfaceContainerHighest,
                                foregroundColor: scheme.onSurface,
                              ),
                              icon: Icon(
                                state.muted
                                    ? Icons.mic_off_rounded
                                    : Icons.mic_rounded,
                              ),
                            ),
                            const SizedBox(width: 16),
                            if (isVideo)
                              IconButton.filled(
                                onPressed: controller.toggleCamera,
                                tooltip: state.cameraEnabled
                                    ? l10n.turnCameraOffButton
                                    : l10n.turnCameraOnButton,
                                style: IconButton.styleFrom(
                                  backgroundColor:
                                      scheme.surfaceContainerHighest,
                                  foregroundColor: scheme.onSurface,
                                ),
                                icon: Icon(
                                  state.cameraEnabled
                                      ? Icons.videocam_rounded
                                      : Icons.videocam_off_rounded,
                                ),
                              ),
                            if (isVideo) const SizedBox(width: 16),
                            IconButton.filled(
                              onPressed: controller.endCall,
                              tooltip: l10n.endCallButton,
                              icon: const Icon(Icons.call_end_rounded),
                              style: IconButton.styleFrom(
                                backgroundColor: scheme.error,
                                foregroundColor: scheme.onError,
                              ),
                            ),
                          ],
                        ),
                    ],
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
