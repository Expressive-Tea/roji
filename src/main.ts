import { app } from './app.ts';

const port = Number(process.env.PORT ?? 3000);
await app.listen(port);
console.log(`🍵 tea-gateway on http://localhost:${port}`);
