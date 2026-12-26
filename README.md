# 🍵 tea-gateway

An LLM gateway that decides before it spends. It speaks OpenAI's chat completions, and three guards stand between a request and a model you pay for. Built with [Green Tea](https://green-tea.expressive-tea.io), the TypeScript web framework where **your API is a graph, not a middleware chain**.

```ts
@Step({ provides: 'client',      needs: ['clients', 'req'],          guard: true })  // who are you?
@Step({ provides: 'chat',        needs: ['client', 'req'],           guard: true })  // what do you want?
@Step({ provides: 'reservation', needs: ['client', 'chat', 'ledger'], guard: true })  // can you pay for it?
```

Guards run first and one at a time. Nothing else on the route starts until the last one says yes, wherever they are listed. The whole decision is in [`src/guards.ts`](src/guards.ts).

> Built on `@green-tea/core` **26.11.0-rc.4**, a release candidate. This is a demo, not a product.

## Run it

Needs Node 22 or later. No API key: by default the model is a fake one, so it costs nothing.

```bash
npm install
npm run dev      # http://localhost:3000
```

Pick **Bob** on the page and press **Send 10 different ones at once**. He can pay for two. Two reach the model, and eight get a `429`.

With a real model, such as [Ollama](https://ollama.com):

```bash
MODEL_URL=http://localhost:11434/v1 SMALL_MODEL=llama3.2:1b LARGE_MODEL=llama3.2 npm run dev
```

Any OpenAI client works against it:

```bash
curl -i localhost:3000/v1/chat/completions -H 'authorization: Bearer demo-ana' \
  -H 'content-type: application/json' -d '{"messages":[{"role":"user","content":"How hot for sencha?"}]}'

curl -s localhost:3000/v1/usage -H 'authorization: Bearer demo-ana'
```

## What it does

- **Budget per client.** Tokens per hour. The guard sets aside the most a request could cost, and the handler settles the real number afterwards. That is why ten requests that arrive together cannot spend the same tokens.
- **Refunds.** A call that fails gives its tokens back.
- **Routing.** `auto` sends short questions to the small model, and long ones or code to the large one. `small` and `large` insist.
- **Cache.** The same client asking the same thing gets the same answer for free. Answers are never shared between clients.

What the gateway did is in the headers: `x-gateway-model`, `x-gateway-cache` and `x-gateway-tokens-remaining`.

## Limits worth knowing

- **No streaming.** `stream: true` gets a `422`.
- **The estimate is rough**, about one token per three characters. In languages that use more tokens per character, a request can cost more than was set aside, and the difference comes out of the budget afterwards.
- **A failed call may still have cost you** at the provider, for instance after a timeout. The client is not charged for it here.
- **The budget is checked before the cache**, so a client with nothing left gets a `429` even for a cached answer.
- **Everything is in memory**: one process, and a restart starts clean.

## Configuration

| Variable | Default | |
|---|---|---|
| `PORT` | `3000` | |
| `CLIENTS` | two demo clients | `name:key:tokensPerHour`, comma separated. **Set it before you expose this** |
| `MODEL_URL`, `MODEL_KEY` | unset: the fake model | OpenAI-compatible base URL |
| `SMALL_MODEL`, `LARGE_MODEL` | `small`, `large` | the names your server knows |

## Tests

```bash
npm test
```

They count what reaches the model, because that is what a gateway is for.

## License

[MIT](LICENSE)
