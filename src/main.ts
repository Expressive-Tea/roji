import { app } from './app.ts';

const port = Number(process.env.PORT ?? 3000);
await app.listen(port);
console.log(`🍵 roji on http://localhost:${port}`);
