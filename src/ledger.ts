import { HttpError } from '@green-tea/core';

export interface Client {
  name: string;
  tokensPerHour: number;
}

export interface Reservation {
  /** Replaces the estimate with what the call really cost. Zero gives it all back. Counts once. */
  settle(tokens: number): void;
}

const HOUR = 3_600_000;

/**
 * Tokens per client, in fixed one-hour windows. `reserve` takes the most a request could cost before
 * it is sent, in one synchronous step, so requests that arrive together cannot spend the same tokens.
 */
export class Ledger {
  private readonly windows = new Map<string, { used: number; endsAt: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  private window(client: Client): { used: number; endsAt: number } {
    let window = this.windows.get(client.name);
    if (!window || window.endsAt <= this.now()) {
      window = { used: 0, endsAt: this.now() + HOUR };
      this.windows.set(client.name, window);
    }
    return window;
  }

  remaining(client: Client): number {
    return client.tokensPerHour - this.window(client).used;
  }

  reserve(client: Client, tokens: number): Reservation {
    if (tokens > client.tokensPerHour) {
      throw new HttpError(400, `this request may cost ${tokens} tokens and your hourly budget is ${client.tokensPerHour}`);
    }
    const window = this.window(client);
    if (window.used + tokens > client.tokensPerHour) {
      const seconds = Math.ceil((window.endsAt - this.now()) / 1000);
      throw new HttpError(
        429,
        `this request may cost ${tokens} tokens and you have ${client.tokensPerHour - window.used} left this hour`,
        undefined,
        { 'retry-after': String(seconds) },
      );
    }
    window.used += tokens;
    let settled = false;
    return {
      settle(actual) {
        if (settled) return;
        settled = true;
        window.used += actual - tokens; // the window it was taken from, even if a new one has begun
      },
    };
  }
}
