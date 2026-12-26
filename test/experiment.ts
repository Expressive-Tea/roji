// The numbers in the README: `npm run experiment`
import { buildApp } from '../src/app.ts';
import { Ledger, type Client, type Reservation } from '../src/ledger.ts';
import { estimate, type Upstream } from '../src/upstream.ts';

const BUDGET = 600; // Bob's tokens per hour
const COST = 210;

/** Checks the budget and charges when the answer arrives, which is the obvious way to write it. */
class CheckThenCharge extends Ledger {
  override reserve(client: Client, tokens: number): Reservation {
    super.reserve(client, tokens).settle(0); // same refusal, but nothing is set aside
    return { settle: (actual) => void (actual && super.reserve({ ...client, tokensPerHour: Infinity }, actual)) };
  }
}

async function trial(ledger: Ledger, atOnce: number) {
  let calls = 0;
  const upstream: Upstream = {
    async complete({ messages }) {
      calls++;
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { text: 'ok', promptTokens: estimate(messages), completionTokens: COST - estimate(messages) };
    },
  };
  const app = buildApp({ upstream, ledger });
  await Promise.all(
    Array.from({ length: atOnce }, (_, i) =>
      app.fetch(
        new Request('http://x/v1/chat/completions', {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: 'Bearer demo-bob' },
          body: JSON.stringify({ messages: [{ role: 'user', content: `q${i}` }], max_tokens: 205 }),
        }),
      ),
    ),
  );
  await app.close();
  return { calls, spent: calls * COST };
}

console.log(`budget ${BUDGET} tokens, ${COST} per call: it pays for ${Math.floor(BUDGET / COST)} calls\n`);
console.log('at once | control: calls, tokens | roji: calls, tokens');
for (const atOnce of [1, 2, 5, 10, 50]) {
  const control = await trial(new CheckThenCharge(), atOnce);
  const roji = await trial(new Ledger(), atOnce);
  console.log(`${String(atOnce).padStart(7)} | ${control.calls}, ${control.spent} | ${roji.calls}, ${roji.spent}`);
}
