import type { DeviceTokenRecord } from '../notifications.types';

export const PUSH_TRANSPORT = Symbol('PUSH_TRANSPORT');

export interface PushMessage {
  notificationId: string;
  type: string;
  entityType: string | null;
  entityId: string | null;
  title: string;
  body: string;
  data: Record<string, string>;
}

export interface PushTransport {
  send(device: DeviceTokenRecord, message: PushMessage): Promise<void>;
}

/** Error with a stable code and an optional permanent-device flag. */
export class PushTransportError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly unregisterDevice = false,
  ) {
    super(message);
    this.name = 'PushTransportError';
  }
}
