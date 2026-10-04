import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';

// Workspace scripts run with apps/server as their working directory. Resolve
// the repository environment explicitly so every server entry point reads the
// same configuration regardless of how pnpm launches it.
dotenv.config({
  path: fileURLToPath(new URL('../../../.env', import.meta.url)),
  quiet: true,
});
