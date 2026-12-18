# QR Code Design

## Payload

The backend generates a unique payload per user:

`lemonlink://profile/<username>`

The payload is a profile URL only. It never contains email, phone, tokens, passwords, or other private account data.

## Generation

`GET /discovery/qr/me` returns the payload, username, and relative profile URL. The Flutter app renders the QR code image from the payload using `qr_flutter`. This keeps QR rendering on the client and avoids a binary image dependency in the API.

## Scanning

The Flutter scanner uses `mobile_scanner`. A valid scan must parse to a LEMONLINK username. Accepted forms:

- `lemonlink://profile/<username>`
- A profile URL containing `/profile/<username>`
- A bare valid username

Invalid or unrelated QR codes show an "invalid QR code" message and do not navigate.

## Lookup and privacy

After a valid scan, Flutter opens the normal public profile route `/profile/:username`. The backend's `GET /profiles/:username` enforces authentication, active status, and blocking in both directions. QR scanning therefore cannot bypass privacy rules.
