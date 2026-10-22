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

The sources/markers/weather storage step uses existing relational tables as read authority,
with atomic compatibility mirrors and the existing farm-wide work version check. Other work
collections still depend on the aggregate. This does not complete normalization.

Migration startup skips recorded migrations after a minimal schema preflight. Existing schemas
without a ledger, empty ledgers over existing tables, and inconsistent recorded schemas require
inspection; the runner does not adopt or repair them. Stop old server writers before applying
migration 007 and starting the updated server. Its defensive backfill preserves matching rows
and aggregate insertion order, rejects duplicate identities and divergent rows, and refuses unsupported marker lifecycle
values instead of remapping them. No backfill is needed on a fresh empty database.

Migration 008 mirrors established observation weather links into relational submissions. It does
not recalculate old review associations; missing/cross-farm references or contradictory relational
values stop migration for inspection. New reviews use capture-time, local-date and recorded-location
checks and pin their initial weather association. Forecasts remain excluded from AI prompts.

PostgreSQL regression tests require an explicit disposable connection; each test creates and
removes its own random schema. They are skipped in ordinary memory-only test runs:

```sh
MUNDA_TEST_DATABASE_URL=postgresql://USER@localhost:PORT/TEST_DB pnpm --filter @munda/server test
```

See [scope](docs/CURRENT-SCOPE.md) and [sync design](docs/CURRENT-SYNC-DESIGN.md) for the intended constraints. Design exports, conversational handoffs, private environment files, media and previous development history are deliberately excluded from this repository.
