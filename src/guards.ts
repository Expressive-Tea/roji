import { createHash } from 'node:crypto';
import { Provider, Step, Unauthorized, ValidationError } from '@green-tea/core';
import { z } from 'zod';
import { Ledger, type Client, type Reservation } from './ledger.ts';
import { estimate } from './upstream.ts';

// The three questions a gateway asks before it spends anything: who are you, what do you want, and
// can you pay for it? Each is a guard, so they are asked one at a time, in the order their `needs`
// give, and nothing else starts until the last one says yes.

const digest = (key: string): string => createHash('sha256').update(key).digest('hex');

/** `CLIENTS=name:key:tokensPerHour,…`. The keys are kept only as hashes. */
@Provider({ provides: 'clients' })
export class Clients {
  provide(): { clients: Map<string, Client> } {
    const clients = new Map<string, Client>();
    for (const entry of (process.env.CLIENTS ?? 'ana:demo-ana:3000,bob:demo-bob:600').split(',')) {
      const [name, key, budget] = entry.trim().split(':');
      const tokensPerHour = Number(budget);
      if (!name || !key || !Number.isInteger(tokensPerHour) || tokensPerHour < 1) {
        throw new Error(`CLIENTS: entry ${clients.size + 1} must be name:key:tokensPerHour`); // never print the key
      }
      clients.set(digest(key), { name, tokensPerHour });
    }
    return { clients };
  }
}

@Provider({ provides: 'ledger' })
export class LedgerProvider {
  provide(): { ledger: Ledger } {
    return { ledger: new Ledger() };
  }
}

const ChatBody = z.object({
  model: z.enum(['auto', 'small', 'large']).default('auto'),
  messages: z
    .array(z.object({ role: z.enum(['system', 'user', 'assistant']), content: z.string().max(20_000) }))
    .min(1)
    .max(50),
  max_tokens: z.int().min(1).max(4_000).default(200),
  stream: z.literal(false, 'streaming is not supported here').default(false),
});
export type Chat = z.output<typeof ChatBody>;

interface Ctx {
  headers: Record<string, string | undefined>;
  body: unknown;
  clients: Map<string, Client>;
  ledger: Ledger;
  client: Client;
  chat: Chat;
}

@Step({ provides: 'client', needs: ['clients', 'req'], guard: true })
export class WhoAreYou {
  run({ headers, clients }: Ctx): { client: Client } {
    const [scheme, key] = (headers.authorization ?? '').split(' ');
    const client = scheme === 'Bearer' && key ? clients.get(digest(key)) : undefined;
    if (!client) throw new Unauthorized('unknown API key');
    return { client };
  }
}

@Step({ provides: 'chat', needs: ['client', 'req'], guard: true })
export class WhatDoYouWant {
  run({ body }: Ctx): { chat: Chat } {
    const parsed = ChatBody.safeParse(body);
    if (!parsed.success) throw new ValidationError(parsed.error.issues, 'body');
    return { chat: parsed.data };
  }
}

/** Reserves the most the request could cost. The handler settles it with the real number. */
@Step({ provides: 'reservation', needs: ['client', 'chat', 'ledger'], guard: true })
export class CanYouPay {
  run({ client, chat, ledger }: Ctx): { reservation: Reservation } {
    return { reservation: ledger.reserve(client, estimate(chat.messages) + chat.max_tokens) };
  }
}

/** Not a guard: it refuses nobody. Short questions go to the small model. */
@Step({ provides: 'model', needs: ['chat'] })
export class PickModel {
  run({ chat }: Ctx): { model: string } {
    const { SMALL_MODEL = 'small', LARGE_MODEL = 'large' } = process.env;
    const long = estimate(chat.messages) > 300 || chat.messages.some(({ content }) => content.includes('```'));
    const size = chat.model === 'auto' ? (long ? 'large' : 'small') : chat.model;
    return { model: size === 'large' ? LARGE_MODEL : SMALL_MODEL };
  }
}

