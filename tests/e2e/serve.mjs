// Keeps one test WordPress running, so suites can be rerun without booting it again.
import { startWordPress } from './harness.mjs';

const { base, stop } = await startWordPress({ port: Number(process.env.E2E_PORT ?? 9442), php: process.env.E2E_PHP ?? '8.3' });
console.log(`E2E_BASE=${base}`);
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
await new Promise(() => setInterval(() => {}, 60_000));
