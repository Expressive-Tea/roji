# AGENTS.md — roji

A Green Tea demo with one idea: guards decide before anything is spent. Read `node_modules/@green-tea/core/llms.txt` first.

- Everything that can refuse a request is a `guard: true` step in `src/guards.ts`. The handler never refuses.
- `Ledger.reserve` stays synchronous. An `await` between the check and the subtraction lets requests overspend.
- Never log or print a client's key.
- The README reports an experiment. If you change what it measures, run `npm run experiment` and update the numbers.
- Check: `npm run typecheck && npm test`.
- Commits: Conventional Commits, signed off (`git commit -s`), no AI co-author lines.
