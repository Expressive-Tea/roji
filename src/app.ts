import { createHash, randomUUID } from 'node:crypto';
import { createApp, Get, Html, Module, needs, Post, Provider, Route, Transformer, type TransformerFn } from '@green-tea/core';
import { CanYouPay, Clients, LedgerProvider, PickModel, WhatDoYouWant, WhoAreYou, type Chat } from './guards.ts';
import type { Client, Ledger, Reservation } from './ledger.ts';
import { UpstreamProvider, type Completion, type Upstream } from './upstream.ts';

/** The last 500 answers. ponytail: in memory and with no expiry; use Redis with a TTL for more than one process. */
class Cache {
  private readonly entries = new Map<string, Completion>();
  get(key: string): Completion | undefined {
    return this.entries.get(key);
  }
  set(key: string, value: Completion): void {
    this.entries.set(key, value);
    if (this.entries.size > 500) this.entries.delete(this.entries.keys().next().value!);
  }
}

@Provider({ provides: 'cache' })
class CacheProvider {
  provide(): { cache: Cache } {
    return { cache: new Cache() };
  }
}

interface Answer {
  completion: Completion;
  model: string;
  cached: boolean;
  remaining: number;
}

/** OpenAI's shape in the body, so an existing client works, and what the gateway did in the headers. */
const openai: TransformerFn = (value) => {
  const { completion, model, cached, remaining } = value as Answer;
  const { text, promptTokens, completionTokens } = completion;
  return {
    status: 200,
    headers: {
      'content-type': 'application/json',
      'x-gateway-model': model,
      'x-gateway-cache': cached ? 'hit' : 'miss',
      'x-gateway-tokens-remaining': String(remaining),
    },
    body: JSON.stringify({
      id: `chatcmpl-${randomUUID()}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model,
      choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
      usage: {
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        total_tokens: promptTokens + completionTokens,
      },
    }),
  };
};

@Route('/v1')
class GatewayController {
  /** Only a request that passed every guard gets here, with its tokens already set aside. */
  @Post('/chat/completions')
  @Transformer(openai)
  async complete(
    @needs('client') client: Client,
    @needs('chat') chat: Chat,
    @needs('reservation') reservation: Reservation,
    @needs('model') model: string,
    @needs('upstream') upstream: Upstream,
    @needs('cache') cache: Cache,
    @needs('ledger') ledger: Ledger,
  ): Promise<Answer> {
    // The client is part of the key: what one customer asked must not show in another's response time.
    const key = createHash('sha256')
      .update(JSON.stringify([client.name, model, chat.max_tokens, chat.messages]))
      .digest('hex');
    const hit = cache.get(key);
    let cost = 0; // a hit costs nothing, and neither does a call that fails
    try {
      const completion = hit ?? (await upstream.complete({ model, messages: chat.messages, maxTokens: chat.max_tokens }));
      if (!hit) {
        cost = completion.promptTokens + completion.completionTokens;
        cache.set(key, completion);
      }
      reservation.settle(cost);
      return { completion, model, cached: hit !== undefined, remaining: ledger.remaining(client) };
    } finally {
      reservation.settle(cost); // does nothing when it was settled above
    }
  }

  @Get('/usage')
  usage(@needs('client') client: Client, @needs('ledger') ledger: Ledger) {
    return { client: client.name, tokensPerHour: client.tokensPerHour, remaining: ledger.remaining(client) };
  }
}

@Route('/')
class HomeController {
  @Get('/')
  @Html('public/index.html')
  home() {}
}

@Module({
  mountpoint: '/',
  providers: [Clients, LedgerProvider, UpstreamProvider, CacheProvider],
  steps: [PickModel, CanYouPay, WhatDoYouWant, WhoAreYou], // listed backwards: `needs` decides the order
  controllers: [HomeController, GatewayController],
})
class GatewayModule {}

export const buildApp = (overrides: Record<string, unknown> = {}) => createApp({ modules: [GatewayModule], overrides });
export const app = buildApp();
