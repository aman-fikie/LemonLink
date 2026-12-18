import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';

import '../../auth/application/auth_controller.dart';
import 'calls_api.dart';
import 'calls_models.dart';
import 'messaging_realtime.dart';
import 'realtime_client.dart';

enum CallPhase { idle, ringing, connecting, active, ended, failed, missed, declined, busy }

@immutable
class CallState {
  const CallState({
    this.phase = CallPhase.idle,
    this.call,
    this.error,
    this.muted = false,
    this.cameraEnabled = true,
    this.localStream,
    this.remoteStream,
  });

  final CallPhase phase;
  final CallInfo? call;
  final Object? error;
  final bool muted;
  final bool cameraEnabled;
  final MediaStream? localStream;
  final MediaStream? remoteStream;

  CallState copyWith({
    CallPhase? phase,
    CallInfo? call,
    Object? error,
    bool clearError = false,
    bool? muted,
    bool? cameraEnabled,
    MediaStream? localStream,
    MediaStream? remoteStream,
  }) {
    return CallState(
      phase: phase ?? this.phase,
      call: call ?? this.call,
      error: clearError ? null : (error ?? this.error),
      muted: muted ?? this.muted,
      cameraEnabled: cameraEnabled ?? this.cameraEnabled,
      localStream: localStream ?? this.localStream,
      remoteStream: remoteStream ?? this.remoteStream,
    );
  }
}

final callsApiProvider = Provider<CallsApi>((ref) => HttpCallsApi());

final callControllerProvider =
    StateNotifierProvider<CallController, CallState>((ref) {
  return CallController(
    api: ref.watch(callsApiProvider),
    auth: ref.watch(authControllerProvider.notifier),
    realtime: ref.watch(messagingRealtimeProvider),
  );
});

class CallController extends StateNotifier<CallState> {
  CallController({
    required CallsApi api,
    required AuthController auth,
    required MessagingRealtimeManager realtime,
  })  : _api = api,
        _auth = auth,
        _realtime = realtime,
        super(const CallState()) {
    _subscription = _realtime.events.listen(_onRealtime);
  }

  final CallsApi _api;
  final AuthController _auth;
  final MessagingRealtimeManager _realtime;
  StreamSubscription<RealtimeEvent>? _subscription;

  RTCPeerConnection? _peerConnection;
  RTCVideoRenderer? localRenderer;
  RTCVideoRenderer? remoteRenderer;

  Future<void> startCall({
    required String calleeId,
    required bool video,
  }) async {
    state = state.copyWith(phase: CallPhase.ringing, clearError: true);
    try {
      final call = await _auth.withAccessToken(
        (token) => _api.createCall(
          token,
          calleeId: calleeId,
          type: video ? 'video' : 'audio',
        ),
      );
      state = state.copyWith(call: call);
      await _setupMedia(video: video);
    } catch (error) {
      state = state.copyWith(phase: CallPhase.failed, error: error);
    }
  }

  Future<void> acceptIncoming(String callId) async {
    state = state.copyWith(phase: CallPhase.connecting, clearError: true);
    try {
      final call = await _auth.withAccessToken(
        (token) => _api.acceptCall(token, callId),
      );
      state = state.copyWith(call: call);
      await _setupMedia(video: call.isVideo);
      await _auth.withAccessToken(
        (token) async {
          await _realtime.ensureConnected();
        },
      );
      // Signal acceptance over socket.
      _sendSocket('call:accept', {'callId': callId});
    } catch (error) {
      state = state.copyWith(phase: CallPhase.failed, error: error);
    }
  }

  Future<void> declineIncoming(String callId) async {
    try {
      await _auth.withAccessToken((token) => _api.declineCall(token, callId));
    } catch (_) {}
    _sendSocket('call:decline', {'callId': callId});
    state = const CallState(phase: CallPhase.declined);
  }

  Future<void> endCall() async {
    final call = state.call;
    if (call != null) {
      try {
        await _auth.withAccessToken(
          (token) => _api.endCall(token, call.id),
        );
      } catch (_) {}
      _sendSocket('call:end', {'callId': call.id, 'reason': 'ended'});
    }
    await _cleanup();
    state = const CallState(phase: CallPhase.ended);
  }

  void toggleMute() {
    final stream = state.localStream;
    if (stream == null) return;
    final audioTracks = stream.getAudioTracks();
    final next = !state.muted;
    for (final track in audioTracks) {
      track.enabled = !next;
    }
    state = state.copyWith(muted: next);
  }

  void toggleCamera() {
    final stream = state.localStream;
    if (stream == null) return;
    final videoTracks = stream.getVideoTracks();
    final next = !state.cameraEnabled;
    for (final track in videoTracks) {
      track.enabled = next;
    }
    state = state.copyWith(cameraEnabled: next);
  }

  Future<void> _setupMedia({required bool video}) async {
    final constraints = <String, dynamic>{
      'audio': true,
      'video': video ? {'facingMode': 'user'} : false,
    };
    final stream = await navigator.mediaDevices.getUserMedia(constraints);
    state = state.copyWith(localStream: stream, phase: CallPhase.connecting);

    final turn = await _auth.withAccessToken(
      (token) => _api.getTurnCredentials(token),
    );
    final config = <String, dynamic>{
      'iceServers': turn.iceServers
          .map((s) => <String, dynamic>{
                'urls': s.urls,
                if (s.username != null) 'username': s.username,
                if (s.credential != null) 'credential': s.credential,
              })
          .toList(),
    };
    _peerConnection = await createPeerConnection(config);
    stream.getTracks().forEach((track) {
      _peerConnection?.addTrack(track, stream);
    });
    _peerConnection?.onIceCandidate = (candidate) {
      final call = state.call;
      if (call == null) return;
      _sendSocket('call:ice-candidate', {
        'callId': call.id,
        'candidate': candidate.toMap(),
      });
    };
    _peerConnection?.onTrack = (event) {
      if (event.streams.isNotEmpty) {
        state = state.copyWith(remoteStream: event.streams.first);
      }
    };
    _peerConnection?.onConnectionState = (stateValue) {
      if (stateValue == RTCPeerConnectionState.RTCPeerConnectionStateConnected) {
        state = state.copyWith(phase: CallPhase.active);
      }
    };
  }

  Future<void> _createOffer() async {
    final pc = _peerConnection;
    final call = state.call;
    if (pc == null || call == null) return;
    final offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    _sendSocket('call:offer', {'callId': call.id, 'sdp': offer.sdp});
  }

  Future<void> _handleOffer(String sdp) async {
    final pc = _peerConnection;
    final call = state.call;
    if (pc == null || call == null) return;
    await pc.setRemoteDescription(RTCSessionDescription(sdp, 'offer'));
    final answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    _sendSocket('call:answer', {'callId': call.id, 'sdp': answer.sdp});
  }

  Future<void> _handleAnswer(String sdp) async {
    final pc = _peerConnection;
    if (pc == null) return;
    await pc.setRemoteDescription(RTCSessionDescription(sdp, 'answer'));
  }

  Future<void> _handleIceCandidate(dynamic candidate) async {
    final pc = _peerConnection;
    if (pc == null) return;
    try {
      await pc.addCandidate(RTCIceCandidate(
        candidate['candidate'] as String?,
        candidate['sdpMid'] as String?,
        candidate['sdpMLineIndex'] as int?,
      ));
    } catch (_) {}
  }

  void _sendSocket(String event, Map<String, dynamic> payload) {
    if (_realtime.client.isConnected) {
      _realtime.client.send(event, payload);
    }
  }

  void _onRealtime(RealtimeEvent event) {
    if (!mounted) return;
    switch (event) {
      case RealtimeCallIncoming(:final callId, :final callerId, :final type):
        state = state.copyWith(
          phase: CallPhase.ringing,
          call: CallInfo(
            id: callId,
            callerId: callerId,
            calleeId: _auth.state.user?.id ?? '',
            type: type,
            status: 'ringing',
            startedAt: DateTime.now().toIso8601String(),
          ),
        );
      case RealtimeCallAccepted(:final callId):
        if (state.call?.id != callId) return;
        unawaited(_createOffer());
        state = state.copyWith(phase: CallPhase.connecting);
      case RealtimeCallOffer(:final callId, :final sdp):
        if (state.call?.id != callId) return;
        unawaited(_handleOffer(sdp));
      case RealtimeCallAnswer(:final callId, :final sdp):
        if (state.call?.id != callId) return;
        unawaited(_handleAnswer(sdp));
      case RealtimeCallIceCandidate(:final callId, :final candidate):
        if (state.call?.id != callId) return;
        unawaited(_handleIceCandidate(candidate));
      case RealtimeCallEnded(:final callId):
        if (state.call?.id != callId) return;
        unawaited(_cleanup());
        state = const CallState(phase: CallPhase.ended);
      case RealtimeCallMissed(:final callId):
        if (state.call?.id != callId) return;
        state = const CallState(phase: CallPhase.missed);
      case RealtimeCallFailed(:final callId):
        if (state.call?.id != callId) return;
        state = const CallState(phase: CallPhase.failed);
      case RealtimeCallDeclined(:final callId):
        if (state.call?.id != callId) return;
        state = const CallState(phase: CallPhase.declined);
      default:
        break;
    }
  }

  Future<void> _cleanup() async {
    await _peerConnection?.close();
    _peerConnection = null;
    await state.localStream?.dispose();
    await state.remoteStream?.dispose();
  }

  @override
  void dispose() {
    unawaited(_subscription?.cancel());
    unawaited(_cleanup());
    super.dispose();
  }
}