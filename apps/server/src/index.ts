import './env.js';
import { createApp } from './app.js';

const port = Number(process.env.MUNDA_PORT ?? 4200);
const app = createApp();

await app.listen({ host: '0.0.0.0', port });
