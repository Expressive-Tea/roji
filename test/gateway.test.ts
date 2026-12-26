import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, beforeEach, test } from 'node:test';
import { HttpError } from '@green-tea/core';
import { buildApp } from '../src/app.ts';
import { Ledger } from '../src/ledger.ts';
import { HttpUpstream, type Upstream } from '../src/upstream.ts';

/** Counts what reaches the model, which is what a gateway is judged by. */
let calls: string[] = [];
let broken = false;
const upstream: Upstream = {
  async complete({ model }) {
    calls.push(model);
    await new Promise((resolve) => setTimeout(resolve, 10));
    if (broken) throw new HttpError(502, 'the model server answered 500');
    return { text: 'hi', promptTokens: 60, completionTokens: 40 };
  },
};

let app = buildApp({ upstream });
beforeEach(async () => {
  await app.close();
  app = buildApp({ upstream });
  calls = [];
  broken = false;
});
after(() => app.close());

const ask = (content: string, { key = 'demo-bob', ...body }: Record<string, unknown> = {}) =>
  app.fetch(
    new Request('http://x/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ messages: [{ role: 'user', content }], ...body }),
    }),
  );
const remaining = async (key = 'demo-bob') =>
  (await (await app.fetch(new Request('http://x/v1/usage', { headers: { authorization: `Bearer ${key}` } }))).json()).remaining;

test('a refused request never reaches the model, and costs nothing', async () => {
  assert.equal((await ask('hi', { key: 'stolen' })).status, 401);
  assert.equal((await ask('hi', { model: 'gpt-9' })).status, 422);
  assert.equal((await ask('hi', { stream: true })).status, 422);
  assert.equal((await ask('hi', { max_tokens: 4_000 })).status, 400); // more than the whole budget
  assert.deepEqual(calls, []);
  assert.equal(await remaining(), 600);
});

test('ten at once, with money for two: two reach the model', async () => {
  // 'n 0' reserves 5 + 200 = 205 of 600, so a third would need 615.
  const all = await Promise.all(Array.from({ length: 10 }, (_, i) => ask(`n ${i}`)));
  const status = all.map((res) => res.status);
  assert.equal(status.filter((s) => s === 200).length, 2);
  assert.equal(status.filter((s) => s === 429).length, 8);
  assert.equal(calls.length, 2);
  assert.ok(Number(all.find((res) => res.status === 429)!.headers.get('retry-after')) > 3_500);
  assert.equal(await remaining(), 400); // they paid the real 100 each, not the 205 set aside
});

test('the same question again is free, but only for the client that asked it', async () => {
  const first = await ask('hot water?');
  const again = await ask('hot water?');
  assert.deepEqual([first, again].map((res) => res.headers.get('x-gateway-cache')), ['miss', 'hit']);
  assert.equal(await remaining(), 500);
  assert.equal((await ask('hot water?', { key: 'demo-ana' })).headers.get('x-gateway-cache'), 'miss');
  assert.equal(calls.length, 2);
});

test('a call that fails gives the tokens back and is not cached', async () => {
  broken = true;
  assert.equal((await ask('hi')).status, 502);
  assert.equal(await remaining(), 600);
  broken = false;
  assert.equal((await ask('hi')).headers.get('x-gateway-cache'), 'miss');
});

test('short goes to the small model, long or code to the large one, and the caller can insist', async () => {
  const as = { key: 'demo-ana' };
  await ask('hi', as);
  await ask('x'.repeat(1_200), as);
  await ask('fix ```a+```', as);
  await ask('hi', { ...as, model: 'large' });
  assert.deepEqual(calls, ['small', 'large', 'large', 'large']);
});

test('the ledger opens a new window each hour, and a late settlement stays in its own', () => {
  let now = 0;
  const ledger = new Ledger(() => now);
  const client = { name: 'c', tokensPerHour: 100 };
  const late = ledger.reserve(client, 80);
  assert.throws(() => ledger.reserve(client, 21), /20 left/);
  now = 3_600_000;
  assert.equal(ledger.remaining(client), 100);
  late.settle(0);
  late.settle(0);
  assert.equal(ledger.remaining(client), 100);
});

test('speaks to an OpenAI-compatible server and hides why it failed', async () => {
  let status = 200;
  const server = createServer((_, res) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end('{"choices":[{"message":{"content":"70 °C"}}],"usage":{"prompt_tokens":7,"completion_tokens":3}}');
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const url = `http://localhost:${(server.address() as AddressInfo).port}/v1`;
  const request = { model: 'm', messages: [{ role: 'user' as const, content: 'hot?' }], maxTokens: 10 };
  assert.deepEqual(await new HttpUpstream(url).complete(request), { text: '70 °C', promptTokens: 7, completionTokens: 3 });
  status = 401;
  await assert.rejects(new HttpUpstream(url).complete(request), /answered 401/);
  server.close();
  await assert.rejects(new HttpUpstream(url).complete(request), /did not answer/);
});
