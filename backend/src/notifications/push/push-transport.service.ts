import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as jwt from 'jsonwebtoken';
import { connect, type ClientHttp2Session } from 'node:http2';
import type { DeviceTokenRecord } from '../notifications.types';
import {
  PushTransportError,
  type PushMessage,
  type PushTransport,
} from './push.types';

const PUSH_TIMEOUT_MS = 5000;

function encodeHeaderText(value: string): string {
  // HTTP header values must be ASCII for most push endpoints. ntfy accepts
  // RFC 2047 encoded UTF-8 titles (for example Amharic).
  if (/^[\x20-\x7e]*$/.test(value)) {
    return value;
  }
  return `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`;
}

/**
 * Delivers push messages without Firebase:
 * - UnifiedPush / ntfy (Android): HTTP POST to the registered endpoint URL.
 * - APNs (iOS): HTTP/2 provider API with an ES256 provider token.
 */
@Injectable()
export class PushTransportService implements PushTransport {
  private readonly logger = new Logger(PushTransportService.name);

  constructor(private readonly config: ConfigService) {}

  async send(device: DeviceTokenRecord, message: PushMessage): Promise<void> {
    if (device.provider === 'unifiedpush') {
      await this.sendUnifiedPush(device.endpoint, message);
      return;
    }
    if (device.provider === 'apns') {
      await this.sendApns(device.endpoint, message);
      return;
    }
    throw new PushTransportError(
      'PUSH_PROVIDER_UNSUPPORTED',
      'Unsupported push provider',
      true,
    );
  }

  private async sendUnifiedPush(
    endpoint: string,
    message: PushMessage,
  ): Promise<void> {
    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          Title: encodeHeaderText(message.title),
          Priority: 'default',
          'X-Lemonlink-Notification-Id': message.notificationId,
          'X-Lemonlink-Type': message.type,
          ...(message.entityType
            ? { 'X-Lemonlink-Entity-Type': message.entityType }
            : {}),
          ...(message.entityId
            ? { 'X-Lemonlink-Entity-Id': message.entityId }
            : {}),
        },
        body: message.body,
        signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
      });
    } catch (error) {
      throw new PushTransportError(
        'PUSH_NETWORK_ERROR',
        error instanceof Error ? error.message : 'Push network error',
      );
    }

    if (response.ok) return;

    const unregister = response.status === 404 || response.status === 410;
    throw new PushTransportError(
      unregister ? 'PUSH_ENDPOINT_GONE' : 'PUSH_REJECTED',
      `UnifiedPush endpoint answered ${response.status}`,
      unregister,
    );
  }

  private apnsConfig(): {
    keyId: string;
    teamId: string;
    bundleId: string;
    privateKey: string;
    production: boolean;
  } | null {
    const keyId = this.config.get<string>('APNS_KEY_ID');
    const teamId = this.config.get<string>('APNS_TEAM_ID');
    const bundleId = this.config.get<string>('APNS_BUNDLE_ID');
    const privateKey = this.config
      .get<string>('APNS_PRIVATE_KEY')
      ?.replace(/\\n/g, '\n');
    if (!keyId || !teamId || !bundleId || !privateKey) {
      return null;
    }
    return {
      keyId,
      teamId,
      bundleId,
      privateKey,
      production:
        (this.config.get<string>('APNS_PRODUCTION') ?? 'false')
          .trim()
          .toLowerCase() === 'true',
    };
  }

  private async sendApns(token: string, message: PushMessage): Promise<void> {
    const config = this.apnsConfig();
    if (!config) {
      throw new PushTransportError(
        'PUSH_NOT_CONFIGURED',
        'APNs is not configured on the server',
      );
    }

    let providerToken: string;
    try {
      providerToken = jwt.sign({ iss: config.teamId }, config.privateKey, {
        algorithm: 'ES256',
        keyid: config.keyId,
        expiresIn: '45m',
      });
    } catch {
      throw new PushTransportError(
        'PUSH_NOT_CONFIGURED',
        'APNs signing key is not valid',
      );
    }

    const host = config.production
      ? 'https://api.push.apple.com'
      : 'https://api.sandbox.push.apple.com';
    const payload = JSON.stringify({
      aps: {
        alert: { title: message.title, body: message.body },
        sound: 'default',
      },
      notificationId: message.notificationId,
      type: message.type,
      entityType: message.entityType,
      entityId: message.entityId,
      data: message.data,
    });

    const status = await new Promise<number>((resolve, reject) => {
      let session: ClientHttp2Session | null = null;
      let settled = false;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          session?.close();
        } catch {
          // Ignore close errors.
        }
        fn();
      };
      const timer = setTimeout(() => {
        finish(() =>
          reject(
            new PushTransportError(
              'PUSH_NETWORK_ERROR',
              'APNs request timed out',
            ),
          ),
        );
      }, PUSH_TIMEOUT_MS);

      try {
        session = connect(host);
        session.on('error', (error) => {
          finish(() =>
            reject(
              new PushTransportError(
                'PUSH_NETWORK_ERROR',
                error.message || 'APNs connection error',
              ),
            ),
          );
        });
        const request = session.request({
          ':method': 'POST',
          ':path': `/3/device/${encodeURIComponent(token)}`,
          authorization: `bearer ${providerToken}`,
          'apns-topic': config.bundleId,
          'apns-push-type': 'alert',
          'content-type': 'application/json',
        });
        let responseStatus = 0;
        let responseBody = '';
        request.setEncoding('utf8');
        request.on('response', (headers) => {
          const raw = headers[':status'];
          responseStatus = typeof raw === 'number' ? raw : Number(raw ?? 0);
        });
        request.on('data', (chunk: string) => {
          if (responseBody.length < 1000) responseBody += chunk;
        });
        request.on('error', (error) => {
          finish(() =>
            reject(
              new PushTransportError(
                'PUSH_NETWORK_ERROR',
                error.message || 'APNs request error',
              ),
            ),
          );
        });
        request.on('end', () => {
          if (responseStatus >= 200 && responseStatus < 300) {
            finish(() => resolve(responseStatus));
            return;
          }
          let reason = '';
          try {
            reason =
              (JSON.parse(responseBody) as { reason?: string }).reason ?? '';
          } catch {
            // Keep the status only.
          }
          const gone =
            responseStatus === 410 ||
            reason === 'BadDeviceToken' ||
            reason === 'Unregistered';
          finish(() =>
            reject(
              new PushTransportError(
                gone ? 'PUSH_ENDPOINT_GONE' : 'PUSH_REJECTED',
                `APNs answered ${responseStatus}${reason ? ` ${reason}` : ''}`,
                gone,
              ),
            ),
          );
        });
        request.end(payload);
      } catch (error) {
        this.logger.warn('APNs send failed to start');
        finish(() =>
          reject(
            new PushTransportError(
              'PUSH_NETWORK_ERROR',
              error instanceof Error ? error.message : 'APNs error',
            ),
          ),
        );
      }
    });

    if (status < 200 || status >= 300) {
      throw new PushTransportError('PUSH_REJECTED', 'APNs rejected request');
    }
  }
}
