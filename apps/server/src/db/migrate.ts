import '../env.js';
import pg from 'pg';
import { runMigrations } from './migrations.js';

const connectionString = process.env.DATABASE_URL ?? process.env.MUNDA_DATABASE_URL;
if (!connectionString) throw new Error('DATABASE_URL or MUNDA_DATABASE_URL is required');
const client = new pg.Client({ connectionString });
await client.connect();
try {
  await runMigrations(client);
  console.log('Migrations verified and pending migrations applied');
} finally {
  await client.end();
}
