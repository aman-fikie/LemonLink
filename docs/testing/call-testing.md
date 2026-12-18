# Call Testing

## Backend

- Call authorization: unconnected, blocked, suspended users are rejected.
- Incoming call delivery over Socket.IO.
- Accept, decline, cancel, end, missed timeout, and WebRTC failure reporting.
- Signaling relay only between the two participants.
- Multi-instance behavior through the Redis Socket.IO adapter and Redis active-call keys.

## Flutter

- Call screens render ringing, connecting, active, ended, missed, declined, and failed states.
- Mute and camera toggles update track enabled state.
- Call duration timer increments while active.

## Commands

Backend:
```
cd backend
npm test
npm run build
```

Flutter:
```
cd mobile
flutter analyze
flutter test
```