import '../env.js';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import pg from 'pg';

const connectionString = process.env.DATABASE_URL ?? process.env.MUNDA_DATABASE_URL;
if (!connectionString) throw new Error('DATABASE_URL or MUNDA_DATABASE_URL is required');

const client = new pg.Client({ connectionString });
await client.connect();
try {
  for (const name of [
    '001_initial.sql',
    '002_planner_setup.sql',
    '003_sync_protocol.sql',
    '004_normalized_current_state.sql',
    '005_suggestion_context.sql',
    '006_planner_voice.sql',
  ]) {
    const migration = resolve(
      fileURLToPath(new URL(`../../../../database/migrations/${name}`, import.meta.url)),
    );
    await client.query(await readFile(migration, 'utf8'));
    console.log(`Applied ${name.replace('.sql', '')}`);
  }
} finally {
  await client.end();
}
