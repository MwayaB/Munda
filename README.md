# Munda

A provenance-first farm operations MVP: plan work, send human-recorded instructions, collect field evidence, review observations, and propose follow-up work.

## Repository

- `apps/planner-web`: React/Vite planner UI.
- `apps/server`: Fastify API, media storage, weather and optional AI services.
- `apps/operator-mobile`: Expo operator application; retained as work in progress, not verified against every current server workflow.
- `packages/contracts`: shared TypeScript/Zod contracts and deterministic instrument catalog.
- `database/migrations`: PostgreSQL schema migrations.

Tests live beside server modules and in `apps/planner-web/tests`.

## Local development

Use Node.js 22 LTS and pnpm 11.19.0 (as pinned in `package.json`).

```sh
corepack enable
corepack prepare pnpm@11.19.0 --activate
pnpm install --frozen-lockfile
cp .env.example .env
pnpm dev:all
```

Planner: http://localhost:5173. API: http://localhost:4200.
Without `MUNDA_DATABASE_URL` or `DATABASE_URL`, development state is held in memory and is lost when the server restarts. Media files are stored locally separately.

Optional PostgreSQL:

```sh
docker compose up -d postgres
# Set MUNDA_DATABASE_URL using the local example in .env.example.
pnpm db:migrate
pnpm dev:all
```

The Compose credentials are development-only. Do not expose this database or the unauthenticated development API to the public internet.

## Optional services

- Forecasts use Open-Meteo. The planner API URL can be overridden with `VITE_MUNDA_API_URL` in `apps/planner-web/.env`.
- Set `GROQ_API_KEY` in the root `.env` for server-side AI suggestions and transcription. Never put private API keys in browser-prefixed environment variables.
- Planner recording transcription is secondary to task delivery. Manual transcript entry is supported if ASR is unavailable.
- For the operator app, configure `EXPO_PUBLIC_MUNDA_API_URL` in its Expo environment to an API address reachable from the phone, then run `pnpm dev:operator`.

## Verification

```sh
pnpm test
pnpm typecheck
pnpm build
pnpm lint
```

This is development source, not a production release. PostgreSQL end-to-end behavior, live ASR/model output, current operator integration, and full browser flows require further verification. Some work-state persistence still uses a compatibility aggregate alongside relational tables. Background transcription uses a process-local queue; interrupted work requires retry. External forecast snapshots are not yet included in observation-triggered suggestion prompts.

See [scope](docs/CURRENT-SCOPE.md) and [sync design](docs/CURRENT-SYNC-DESIGN.md) for the intended constraints. Design exports, conversational handoffs, private environment files, media and previous development history are deliberately excluded from this repository.
