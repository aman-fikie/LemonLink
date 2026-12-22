import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';

import '../../auth/application/auth_api.dart';
import '../../auth/application/auth_controller.dart';
import '../../auth/application/auth_models.dart';
import 'calls_api.dart';
import 'calls_models.dart';
import 'messaging_realtime.dart';
import 'realtime_client.dart';

enum CallPhase {
  idle,
  ringing,
  connecting,
  active,
  ended,
  failed,
  missed,
  declined,
  busy,
}

enum CallDirection { outgoing, incoming }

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
    this.direction = CallDirection.outgoing,
    this.peerName,
    this.peerAvatarUrl,
  });

  final CallPhase phase;
  final CallInfo? call;
  final Object? error;
  final bool muted;
  final bool cameraEnabled;
  final MediaStream? localStream;
  final MediaStream? remoteStream;
  final CallDirection direction;
  final String? peerName;
  final String? peerAvatarUrl;

  bool get isTerminal =>
      phase == CallPhase.ended ||
      phase == CallPhase.failed ||
      phase == CallPhase.missed ||
      phase == CallPhase.declined ||
      phase == CallPhase.busy;

  CallState copyWith({
    CallPhase? phase,
    CallInfo? call,
    Object? error,
    bool clearError = false,
    bool? muted,
    bool? cameraEnabled,
    MediaStream? localStream,
    MediaStream? remoteStream,
    CallDirection? direction,
    String? peerName,
    String? peerAvatarUrl,
  }) {
    return CallState(
      phase: phase ?? this.phase,
      call: call ?? this.call,
      error: clearError ? null : (error ?? this.error),
      muted: muted ?? this.muted,
      cameraEnabled: cameraEnabled ?? this.cameraEnabled,
      localStream: localStream ?? this.localStream,
      remoteStream: remoteStream ?? this.remoteStream,
      direction: direction ?? this.direction,
      peerName: peerName ?? this.peerName,
      peerAvatarUrl: peerAvatarUrl ?? this.peerAvatarUrl,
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
  Future<void> _signalQueue = Future<void>.value();
  bool _acceptedByCallee = false;
  bool _offerSent = false;
  bool _remoteDescriptionSet = false;
  bool _finishing = false;
  String? _pendingOfferSdp;
  String? _pendingAnswerSdp;
  final List<dynamic> _pendingCandidates = [];

  /// Creates the call, then starts local media setup in the background so the
  /// caller can open the call screen immediately. Returns the created call, or
  /// null when creation failed (see [CallState.error] and failed phase).
  Future<CallInfo?> startCall({
    required String calleeId,
    required bool video,
    String? calleeName,
    String? calleeAvatarUrl,
  }) async {
    if (_isActivePhase(state.phase)) {
      return null;
    }
    await _cleanupMedia();
    _resetSignaling();
    state = CallState(
      phase: CallPhase.ringing,
      direction: CallDirection.outgoing,
      peerName: calleeName,
      peerAvatarUrl: calleeAvatarUrl,
    );
    try {
      await _ensureRealtime();
      final call = await _auth.withAccessToken(
        (token) => _api.createCall(
          token,
          calleeId: calleeId,
          type: video ? 'video' : 'audio',
        ),
      );
      if (!mounted) {
        return call;
      }
      state = state.copyWith(call: call, phase: CallPhase.ringing);
      unawaited(_prepareMedia(video: video, isCaller: true));
      return call;
    } catch (error) {
      await _cleanupMedia();
      if (mounted) {
        state = CallState(
          phase: CallPhase.failed,
          error: error,
          direction: CallDirection.outgoing,
          peerName: calleeName,
          peerAvatarUrl: calleeAvatarUrl,
        );
      }
      return null;
    }
  }

  /// Accepts an incoming call. Local media and the peer connection are ready
  /// before accepting, so the caller's offer cannot arrive before we can
  /// handle it. Returns true when the call was accepted.
  Future<bool> acceptIncoming(String callId) async {
    CallInfo? info = state.call?.id == callId ? state.call : null;
    try {
      info ??= await _auth.withAccessToken(
        (token) => _api.getCall(token, callId),
      );
    } catch (error) {
      if (mounted) {
        state = state.copyWith(phase: CallPhase.failed, error: error);
      }
      return false;
    }
    if (!mounted) {
      return false;
    }
    final callInfo = info;
    if (callInfo == null) {
      return false;
    }
    state = state.copyWith(
      call: callInfo,
      phase: CallPhase.connecting,
      direction: CallDirection.incoming,
      clearError: true,
    );
    try {
      await _ensureRealtime();
      await _prepareMedia(video: callInfo.isVideo, isCaller: false);
      final call = await _auth.withAccessToken(
        (token) => _api.acceptCall(token, callId),
      );
      if (!mounted) {
        return false;
      }
      state = state.copyWith(call: call, phase: CallPhase.connecting);
      _enqueueSignal(_processPendingSignals);
      return true;
    } catch (error) {
      await _failActiveCall(error, notifyPeer: true, callId: callId);
      return false;
    }
  }

  Future<void> declineIncoming(String callId) async {
    try {
      await _auth.withAccessToken((token) => _api.declineCall(token, callId));
    } catch (_) {
      // Best effort; the ring timeout will finalize the call if offline.
    }
    final call = state.call;
    await _cleanupMedia();
    if (mounted && call?.id == callId) {
      state = CallState(phase: CallPhase.declined, call: call);
    }
  }

  Future<void> endCall() async {
    final call = state.call;
    final wasOutgoingRinging =
        state.phase == CallPhase.ringing &&
        state.direction == CallDirection.outgoing;
    if (call != null) {
      try {
        await _auth.withAccessToken(
          (token) => wasOutgoingRinging
              ? _api.cancelCall(token, call.id)
              : _api.endCall(token, call.id),
        );
      } catch (_) {
        // Local cleanup must still happen if the server is unreachable.
      }
    }
    await _cleanupMedia();
    if (mounted) {
      state = CallState(phase: CallPhase.ended, call: call);
    }
  }

  /// Ends any call and clears state, for example on sign-out.
  Future<void> reset() async {
    if (_isActivePhase(state.phase)) {
      await endCall();
    } else {
      await _cleanupMedia();
      if (mounted) {
        state = const CallState();
      }
    }
  }

  void toggleMute() {
    final stream = state.localStream;
    if (stream == null) {
      return;
    }
    final next = !state.muted;
    for (final track in stream.getAudioTracks()) {
      track.enabled = !next;
    }
    state = state.copyWith(muted: next);
  }

  void toggleCamera() {
    final stream = state.localStream;
    if (stream == null) {
      return;
    }
    final videoTracks = stream.getVideoTracks();
    if (videoTracks.isEmpty) {
      return;
    }
    final next = !state.cameraEnabled;
    for (final track in videoTracks) {
      track.enabled = next;
    }
    state = state.copyWith(cameraEnabled: next);
  }

  Future<void> _prepareMedia({
    required bool video,
    required bool isCaller,
  }) async {
    final callId = state.call?.id;
    if (callId == null) {
      throw const CallException('connection_failed');
    }

    MediaStream stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia(<String, dynamic>{
        'audio': true,
        'video': video ? {'facingMode': 'user'} : false,
      });
    } catch (error) {
      throw _mediaException(error);
    }
    if (!mounted || state.call?.id != callId) {
      await stream.dispose();
      return;
    }
    state = state.copyWith(
      localStream: stream,
      phase: CallPhase.connecting,
      muted: false,
      cameraEnabled: video,
    );

    try {
      final turn = await _auth.withAccessToken(
        (token) => _api.getTurnCredentials(token),
      );
      final config = <String, dynamic>{
        'iceServers': turn.iceServers
            .map(
              (server) => <String, dynamic>{
                'urls': server.urls,
                if (server.username != null) 'username': server.username,
                if (server.credential != null)
                  'credential': server.credential,
              },
            )
            .toList(),
        'sdpSemantics': 'unified-plan',
        'bundlePolicy': 'max-bundle',
        'rtcpMuxPolicy': 'require',
      };
      final pc = await createPeerConnection(config);
      if (!mounted || state.call?.id != callId) {
        await pc.close();
        await stream.dispose();
        return;
      }
      _peerConnection = pc;
      for (final track in stream.getTracks()) {
        await pc.addTrack(track, stream);
      }

      pc.onIceCandidate = (candidate) {
        if (_peerConnection != pc || state.call?.id != callId) {
          return;
        }
        unawaited(
          _sendSignal(
            'call:ice-candidate',
            {'callId': callId, 'candidate': candidate.toMap()},
            failOnError: false,
          ),
        );
      };
      pc.onTrack = (event) {
        if (_peerConnection != pc || !mounted) {
          return;
        }
        if (event.streams.isNotEmpty) {
          state = state.copyWith(remoteStream: event.streams.first);
        }
      };
      pc.onConnectionState = (connectionState) {
        if (_peerConnection != pc ||
            !mounted ||
            state.call?.id != callId) {
          return;
        }
        switch (connectionState) {
          case RTCPeerConnectionState.RTCPeerConnectionStateConnected:
            state = state.copyWith(phase: CallPhase.active);
          case RTCPeerConnectionState.RTCPeerConnectionStateFailed:
            unawaited(
              _failActiveCall(
                const CallException('connection_failed'),
                notifyPeer: true,
                callId: callId,
              ),
            );
          case RTCPeerConnectionState.RTCPeerConnectionStateDisconnected:
            if (state.phase == CallPhase.active) {
              state = state.copyWith(phase: CallPhase.connecting);
            }
          default:
            break;
        }
      };

      _enqueueSignal(_processPendingSignals);
      if (isCaller && _acceptedByCallee) {
        unawaited(_maybeCreateOffer());
      }
    } catch (error) {
      if (error is CallException) {
        rethrow;
      }
      throw const CallException('connection_failed');
    }
  }

  CallException _mediaException(Object error) {
    final text = error.toString().toLowerCase();
    if (text.contains('notallowed') ||
        text.contains('permission') ||
        text.contains('securityerror')) {
      return const CallException('permission_denied');
    }
    if (text.contains('notfound') ||
        text.contains('devicesnotfound') ||
        text.contains('overconstrained') ||
        text.contains('notreadable')) {
      return const CallException('media_unavailable');
    }
    return const CallException('media_unavailable');
  }

  Future<void> _maybeCreateOffer() async {
    if (!_acceptedByCallee ||
        _offerSent ||
        state.direction != CallDirection.outgoing) {
      return;
    }
    final pc = _peerConnection;
    final call = state.call;
    if (pc == null || call == null) {
      return;
    }
    _offerSent = true;
    try {
      final offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await _sendSignal('call:offer', {'callId': call.id, 'sdp': offer.sdp});
    } catch (error) {
      _offerSent = false;
      if (mounted) {
        await _failActiveCall(
          error is CallException
              ? error
              : const CallException('connection_failed'),
        );
      }
    }
  }

  void _enqueueSignal(Future<void> Function() action) {
    _signalQueue = _signalQueue.then((_) async {
      try {
        await action();
      } catch (error) {
        if (mounted && _isActivePhase(state.phase)) {
          await _failActiveCall(
            error is CallException
                ? error
                : const CallException('connection_failed'),
          );
        }
      }
    });
  }

  Future<void> _processPendingSignals() async {
    final pc = _peerConnection;
    if (pc == null || pc.signalingState == RTCSignalingState.RTCSignalingStateClosed) {
      return;
    }
    final call = state.call;
    if (call == null) {
      return;
    }

    final offer = _pendingOfferSdp;
    if (offer != null) {
      _pendingOfferSdp = null;
      await pc.setRemoteDescription(RTCSessionDescription(offer, 'offer'));
      _remoteDescriptionSet = true;
      final answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await _sendSignal('call:answer', {'callId': call.id, 'sdp': answer.sdp});
    }

    final answerSdp = _pendingAnswerSdp;
    if (answerSdp != null) {
      _pendingAnswerSdp = null;
      await pc.setRemoteDescription(RTCSessionDescription(answerSdp, 'answer'));
      _remoteDescriptionSet = true;
    }

    await _flushCandidates();
  }

  Future<void> _flushCandidates() async {
    final pc = _peerConnection;
    if (pc == null || !_remoteDescriptionSet) {
      return;
    }
    while (_pendingCandidates.isNotEmpty) {
      final raw = _pendingCandidates.removeAt(0);
      if (raw is! Map) {
        continue;
      }
      final map = Map<String, dynamic>.from(raw);
      final candidate = map['candidate'];
      if (candidate is! String || candidate.isEmpty) {
        continue;
      }
      final sdpMid = map['sdpMid'];
      final lineIndex = map['sdpMLineIndex'];
      try {
        await pc.addCandidate(
          RTCIceCandidate(
            candidate,
            sdpMid is String ? sdpMid : null,
            lineIndex is num ? lineIndex.toInt() : null,
          ),
        );
      } catch (_) {
        // A candidate can become invalid if the call ended mid-flight.
      }
    }
  }

  Future<void> _sendSignal(
    String event,
    Map<String, dynamic> payload, {
    bool failOnError = true,
  }) async {
    try {
      if (!_realtime.isConnected) {
        await _realtime.ensureConnected();
      }
      if (!_realtime.isConnected) {
        throw const RealtimeSendException();
      }
      final ack = await _realtime.client.sendWithAck(event, payload);
      if (ack['ok'] != true) {
        final error = _socketSignalError(ack['error']);
        if (failOnError) {
          throw error;
        }
      }
    } catch (error) {
      if (!failOnError) {
        return;
      }
      if (error is CallException || error is AuthApiException) {
        rethrow;
      }
      throw const CallException('connection_failed');
    }
  }

  AuthApiException _socketSignalError(Object? raw) {
    String? code;
    String? message;
    if (raw is Map) {
      final value = raw['code'];
      if (value is String) {
        code = value;
      }
      final text = raw['message'];
      if (text is String) {
        message = text;
      }
    }
    final error = switch (code) {
      'UNAUTHORIZED' ||
      'TOKEN_EXPIRED' ||
      'SESSION_REVOKED' ||
      'INVALID_TOKEN' =>
        AuthError.sessionExpired,
      'VALIDATION_ERROR' => AuthError.validation,
      _ => AuthError.unknown,
    };
    return AuthApiException(error, code: code, message: message);
  }

  Future<void> _ensureRealtime() async {
    if (_realtime.isConnected) {
      return;
    }
    await _realtime.ensureConnected();
    if (!_realtime.isConnected) {
      await _realtime.reconnect();
    }
    if (!_realtime.isConnected) {
      throw const CallException('connection_failed');
    }
  }

  void _onRealtime(RealtimeEvent event) {
    if (!mounted) {
      return;
    }
    switch (event) {
      case RealtimeCallIncoming(
          :final callId,
          :final callerId,
          :final type,
          :final callerUsername,
          :final callerDisplayName,
          :final callerAvatarUrl,
        ):
        if (_isActivePhase(state.phase)) {
          return;
        }
        _resetSignaling();
        state = CallState(
          phase: CallPhase.ringing,
          direction: CallDirection.incoming,
          peerName: (callerDisplayName != null && callerDisplayName.isNotEmpty)
              ? callerDisplayName
              : (callerUsername ?? ''),
          peerAvatarUrl: callerAvatarUrl,
          call: CallInfo(
            id: callId,
            callerId: callerId,
            calleeId: _auth.state.user?.id ?? '',
            type: type,
            status: 'ringing',
            startedAt: DateTime.now().toUtc().toIso8601String(),
          ),
        );
      case RealtimeCallAccepted(:final callId):
        if (state.call?.id != callId ||
            state.direction != CallDirection.outgoing) {
          return;
        }
        _acceptedByCallee = true;
        if (state.phase == CallPhase.ringing ||
            state.phase == CallPhase.connecting) {
          state = state.copyWith(phase: CallPhase.connecting);
        }
        unawaited(_maybeCreateOffer());
      case RealtimeCallOffer(:final callId, :final sdp):
        if (state.call?.id != callId) {
          return;
        }
        _pendingOfferSdp = sdp;
        _enqueueSignal(_processPendingSignals);
      case RealtimeCallAnswer(:final callId, :final sdp):
        if (state.call?.id != callId) {
          return;
        }
        _pendingAnswerSdp = sdp;
        _enqueueSignal(_processPendingSignals);
      case RealtimeCallIceCandidate(:final callId, :final candidate):
        if (state.call?.id != callId) {
          return;
        }
        _pendingCandidates.add(candidate);
        _enqueueSignal(_flushCandidates);
      case RealtimeCallEnded(:final callId, :final reason):
        if (state.call?.id != callId) {
          return;
        }
        final phase = switch (reason) {
          'declined' => CallPhase.declined,
          'missed' => CallPhase.missed,
          'failed' => CallPhase.failed,
          _ => CallPhase.ended,
        };
        unawaited(
          _finishFromRemote(
            phase,
            callId,
            error: phase == CallPhase.failed
                ? const CallException('connection_failed')
                : null,
          ),
        );
      case RealtimeCallMissed(:final callId):
        if (state.call?.id != callId) {
          return;
        }
        unawaited(_finishFromRemote(CallPhase.missed, callId));
      case RealtimeCallDeclined(:final callId):
        if (state.call?.id != callId) {
          return;
        }
        unawaited(_finishFromRemote(CallPhase.declined, callId));
      case RealtimeCallFailed(:final callId):
        if (state.call?.id != callId) {
          return;
        }
        unawaited(
          _finishFromRemote(
            CallPhase.failed,
            callId,
            error: const CallException('connection_failed'),
          ),
        );
      default:
        break;
    }
  }

  Future<void> _finishFromRemote(
    CallPhase phase,
    String callId, {
    Object? error,
  }) async {
    if (!mounted || state.call?.id != callId || _finishing) {
      return;
    }
    if (state.isTerminal) {
      // Preserve declined/missed/failed when a follow-up call.ended arrives.
      if (phase == CallPhase.ended) {
        return;
      }
      if (state.phase == CallPhase.declined ||
          state.phase == CallPhase.missed ||
          state.phase == CallPhase.failed) {
        return;
      }
    }
    _finishing = true;
    try {
      final call = state.call;
      final peerName = state.peerName;
      final peerAvatarUrl = state.peerAvatarUrl;
      await _cleanupMedia();
      if (!mounted || state.call?.id != callId) {
        return;
      }
      state = CallState(
        phase: phase,
        call: call,
        error: error,
        peerName: peerName,
        peerAvatarUrl: peerAvatarUrl,
        direction: state.direction,
      );
    } finally {
      _finishing = false;
    }
  }

  Future<void> _failActiveCall(
    Object error, {
    bool notifyPeer = true,
    String? callId,
  }) async {
    final call = state.call;
    final id = callId ?? call?.id;
    final peerName = state.peerName;
    final peerAvatarUrl = state.peerAvatarUrl;
    final direction = state.direction;
    if (notifyPeer && id != null) {
      try {
        await _auth.withAccessToken((token) => _api.failCall(token, id));
      } catch (_) {
        // Best effort; ending locally still releases media.
      }
    }
    await _cleanupMedia();
    if (!mounted) {
      return;
    }
    if (state.call?.id != call?.id) {
      return;
    }
    state = CallState(
      phase: CallPhase.failed,
      call: call,
      error: error,
      peerName: peerName,
      peerAvatarUrl: peerAvatarUrl,
      direction: direction,
    );
  }

  Future<void> _cleanupMedia() async {
    final pc = _peerConnection;
    _peerConnection = null;
    if (pc != null) {
      pc.onIceCandidate = null;
      pc.onTrack = null;
      pc.onConnectionState = null;
      try {
        await pc.close();
      } catch (_) {
        // Peer connection may already be closed.
      }
    }
    final local = state.localStream;
    final remote = state.remoteStream;
    try {
      await local?.dispose();
    } catch (_) {
      // Stream may already be released.
    }
    try {
      await remote?.dispose();
    } catch (_) {
      // Stream may already be released.
    }
    _resetSignaling();
  }

  void _resetSignaling() {
    _acceptedByCallee = false;
    _offerSent = false;
    _remoteDescriptionSet = false;
    _pendingOfferSdp = null;
    _pendingAnswerSdp = null;
    _pendingCandidates.clear();
    _signalQueue = Future<void>.value();
  }

  bool _isActivePhase(CallPhase phase) =>
      phase == CallPhase.ringing ||
      phase == CallPhase.connecting ||
      phase == CallPhase.active;

  @override
  void dispose() {
    unawaited(_subscription?.cancel());
    unawaited(_cleanupMedia());
    super.dispose();
  }
}
