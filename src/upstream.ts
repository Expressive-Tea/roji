import { HttpError, Provider } from '@green-tea/core';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}
export interface Completion {
  text: string;
  promptTokens: number;
  completionTokens: number;
}

/** The thing that costs money. */
export interface Upstream {
  complete(request: { model: string; messages: ChatMessage[]; maxTokens: number }): Promise<Completion>;
}

/** Rough on purpose, and on the high side: a guard needs a number before the model can give the real one. */
export const estimate = (messages: ChatMessage[]): number =>
  Math.ceil(messages.reduce((sum, message) => sum + message.content.length + 12, 0) / 3);

/** Costs nothing and needs no key. */
export class FakeUpstream implements Upstream {
  async complete({ model, messages, maxTokens }: Parameters<Upstream['complete']>[0]): Promise<Completion> {
    await new Promise((resolve) => setTimeout(resolve, 400));
    const text = `(${model}, pretending) You said: ${messages.at(-1)!.content.slice(0, 80)}`;
    return { text, promptTokens: estimate(messages), completionTokens: Math.min(maxTokens, Math.ceil(text.length / 4)) };
  }
}

/** Any server that speaks OpenAI's chat completions, such as Ollama. */
export class HttpUpstream implements Upstream {
  constructor(private readonly url: string, private readonly key?: string) {}

  async complete({ model, messages, maxTokens }: Parameters<Upstream['complete']>[0]): Promise<Completion> {
    const res = await fetch(`${this.url.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(this.key ? { authorization: `Bearer ${this.key}` } : {}) },
      body: JSON.stringify({ model, messages, max_tokens: maxTokens }),
      signal: AbortSignal.timeout(25_000),
    }).catch(() => {
      throw new HttpError(502, 'the model server did not answer');
    });
    if (!res.ok) throw new HttpError(502, `the model server answered ${res.status}`);
    const body = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const text = body.choices?.[0]?.message?.content ?? '';
    return {
      text,
      promptTokens: body.usage?.prompt_tokens ?? estimate(messages),
      completionTokens: body.usage?.completion_tokens ?? Math.ceil(text.length / 3),
    };
  }
}

@Provider({ provides: 'upstream' })
export class UpstreamProvider {
  provide(): { upstream: Upstream } {
    const { MODEL_URL, MODEL_KEY } = process.env;
    return { upstream: MODEL_URL ? new HttpUpstream(MODEL_URL, MODEL_KEY) : new FakeUpstream() };
  }
}
