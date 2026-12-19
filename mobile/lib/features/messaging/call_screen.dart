import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';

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
      if (mounted) setState(() => _elapsed += const Duration(seconds: 1));
    });
  }

  Future<void> _initRenderers() async {
    await _localRenderer.initialize();
    await _remoteRenderer.initialize();
    if (mounted) setState(() => _renderersReady = true);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final state = ref.read(callControllerProvider);
    _syncStreams(state);
  }

  void _syncStreams(CallState state) {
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

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final scheme = Theme.of(context).colorScheme;
    final controller = ref.read(callControllerProvider.notifier);
    final state = ref.watch(callControllerProvider);
    _syncStreams(state);
    final statusText = _statusText(l10n, state);

    return AppScaffold(
      scrollable: false,
      padding: EdgeInsets.zero,
      body: Stack(
        children: [
          if (state.remoteStream != null && _renderersReady)
            Positioned.fill(
              child: RTCVideoView(
                _remoteRenderer,
                objectFit: RTCVideoViewObjectFit.RTCVideoViewObjectFitCover,
              ),
            )
          else
            const Center(child: AppSpinner(size: 40)),
          if (state.localStream != null && _renderersReady)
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
                  objectFit: RTCVideoViewObjectFit.RTCVideoViewObjectFitCover,
                ),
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
                    if (statusText != null)
                      Text(
                        statusText,
                        textAlign: TextAlign.center,
                        style: Theme.of(context).textTheme.bodyMedium?.copyWith(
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
                    if (statusText != null) const SizedBox(height: 12),
                    Row(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        IconButton.filled(
                          onPressed: controller.toggleMute,
                          tooltip:
                              state.muted ? l10n.unmuteButton : l10n.muteButton,
                          style: IconButton.styleFrom(
                            backgroundColor: scheme.surfaceContainerHighest,
                            foregroundColor: scheme.onSurface,
                          ),
                          icon: Icon(
                            state.muted
                                ? Icons.mic_off_rounded
                                : Icons.mic_rounded,
                          ),
                        ),
                        const SizedBox(width: 16),
                        if (state.call?.isVideo == true)
                          IconButton.filled(
                            onPressed: controller.toggleCamera,
                            tooltip: state.cameraEnabled
                                ? l10n.turnCameraOffButton
                                : l10n.turnCameraOnButton,
                            style: IconButton.styleFrom(
                              backgroundColor: scheme.surfaceContainerHighest,
                              foregroundColor: scheme.onSurface,
                            ),
                            icon: Icon(
                              state.cameraEnabled
                                  ? Icons.videocam_rounded
                                  : Icons.videocam_off_rounded,
                            ),
                          ),
                        if (state.call?.isVideo == true)
                          const SizedBox(width: 16),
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
    );
  }
}
