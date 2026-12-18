# Audio and Video Calls API

Base path: `/api/v1`. All endpoints require a Bearer access token unless noted.

## REST endpoints

- `POST /calls` — start a one-to-one call.
  Body: `{ "calleeId": "uuid", "type": "audio" | "video" }`.
  Returns a `CallDto` with `id`, `callerId`, `calleeId`, `type`, `status: "ringing"`, timestamps.
- `GET /calls/:id` — get one call for a participant.
- `POST /calls/:id/accept` — callee accepts.
- `POST /calls/:id/decline` — callee declines.
- `POST /calls/:id/cancel` — caller cancels before answer.
- `POST /calls/:id/end` — end an active call. Body: `{ "reason": "ended" | "failed" }`.
- `POST /calls/:id/failed` — report a WebRTC failure.
- `GET /calls/turn-credentials` — STUN/TURN ICE servers with short-lived credentials.

## Socket.IO events

Client to server:
- `call:accept { callId }`
- `call:decline { callId }`
- `call:cancel { callId }`
- `call:end { callId, reason? }`
- `call:offer { callId, sdp }`
- `call:answer { callId, sdp }`
- `call:ice-candidate { callId, candidate }`

Server to client:
- `call:incoming { callId, callerId, type }`
- `call:accepted { callId }`
- `call:declined { callId }`
- `call:ended { callId, reason }`
- `call:missed { callId }`
- `call:failed { callId, reason }`
- `call:offer { callId, sdp }`
- `call:answer { callId, sdp }`
- `call:ice-candidate { callId, candidate }`

## Rules

- Calls are allowed only between accepted connections.
- Blocked users cannot call each other.
- One active call per user.
- Ring timeout is 30 seconds by default (`CALL_RING_TIMEOUT_SECONDS`).
- Signaling only; media flows peer-to-peer or through TURN.