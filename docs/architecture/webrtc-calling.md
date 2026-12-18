# WebRTC Calling Architecture

## Overview

One-to-one audio and video calls use WebRTC for media and Socket.IO for signaling. The backend never carries RTP media. STUN/TURN (coturn) provides connectivity.

## Components

- `CallsModule`: REST endpoints, session state, authorization, TURN credentials.
- `RealtimeGateway`: signaling relay and call state events over Socket.IO with the Redis adapter.
- Redis: active call tracking (`call:active:<userId>`) and Socket.IO rooms.
- PostgreSQL `calls` table: durable call history.
- coturn: self-hosted STUN/TURN.

## State machine

`ringing` -> `accepted` -> `ended`
`ringing` -> `declined`
`ringing` -> `missed`
`ringing` -> `cancelled`
`accepted` -> `failed`

## TURN credentials

Short-lived credentials use HMAC-SHA1 over `expiry:userId` with `TURN_SECRET`. Configure `TURN_HOST`, `TURN_PORT`, `STUN_HOST`, `TURN_SECRET`, and `TURN_CREDENTIAL_TTL_SECONDS`.