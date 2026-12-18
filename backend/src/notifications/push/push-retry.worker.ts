import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { workersEnabled } from '../workers.util';
import { PushService } from './push.service';

/** Periodically retries notification push rows that still have no sent time. */
@Injectable()
export class PushRetryWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PushRetryWorker.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly push: PushService) {}

  onModuleInit(): void {
    if (!workersEnabled()) return;
    const interval = Number(process.env.PUSH_RETRY_INTERVAL_MS ?? 5000);
    this.timer = setInterval(() => {
      void this.runOnce();
    }, interval);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  async runOnce(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.push.retryPending();
    } catch (error) {
      this.logger.warn(
        `Push retry poll failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    } finally {
      this.running = false;
    }
  }
}
