import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';

import '../../core/widgets/widgets.dart';
import 'application/calls_controller.dart';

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

  @override
  Widget build(BuildContext context) {
    final controller = ref.read(callControllerProvider.notifier);
    final state = ref.watch(callControllerProvider);
    _syncStreams(state);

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
              top: 40,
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
            bottom: 40,
            left: 0,
            right: 0,
            child: Column(
              children: [
                Text(
                  _format(_elapsed),
                  style: const TextStyle(color: Colors.white, fontSize: 18),
                ),
                const SizedBox(height: 16),
                Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    IconButton.filled(
                      onPressed: controller.toggleMute,
                      icon: Icon(
                        state.muted ? Icons.mic_off_rounded : Icons.mic_rounded,
                      ),
                    ),
                    const SizedBox(width: 16),
                    if (state.call?.isVideo == true)
                      IconButton.filled(
                        onPressed: controller.toggleCamera,
                        icon: Icon(
                          state.cameraEnabled
                              ? Icons.videocam_rounded
                              : Icons.videocam_off_rounded,
                        ),
                      ),
                    const SizedBox(width: 16),
                    IconButton.filled(
                      onPressed: controller.endCall,
                      icon: const Icon(Icons.call_end_rounded),
                      style: IconButton.styleFrom(
                        backgroundColor: Colors.red,
                        foregroundColor: Colors.white,
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}