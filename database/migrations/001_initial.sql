BEGIN;
CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS farms (
  id uuid PRIMARY KEY, name text NOT NULL, country_code char(2) NOT NULL, locality text NOT NULL,
  profile jsonb NOT NULL, version integer NOT NULL CHECK (version > 0), created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_events (
  id uuid PRIMARY KEY, farm_id uuid REFERENCES farms(id), actor_id uuid, event_type text NOT NULL,
  entity_type text, entity_id uuid, occurred_at timestamptz NOT NULL, metadata jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS audit_events_farm_time ON audit_events (farm_id, occurred_at DESC);
CREATE TABLE IF NOT EXISTS farm_corrections (
  id uuid PRIMARY KEY, farm_id uuid NOT NULL REFERENCES farms(id), entity_type text NOT NULL, entity_id uuid NOT NULL,
  field text NOT NULL, previous_value jsonb, new_value jsonb, reason_code text NOT NULL, reason_note text,
  applied_by uuid NOT NULL, applied_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS device_events (
  id uuid PRIMARY KEY, farm_id uuid NOT NULL REFERENCES farms(id), device_id uuid NOT NULL, aggregate_id uuid NOT NULL,
  event_type text NOT NULL, payload jsonb NOT NULL, occurred_at timestamptz NOT NULL, acknowledged_at timestamptz,
  UNIQUE (device_id, id)
);
CREATE INDEX IF NOT EXISTS device_events_pending ON device_events (device_id, occurred_at) WHERE acknowledged_at IS NULL;
CREATE TABLE IF NOT EXISTS farm_work_states (
  farm_id uuid PRIMARY KEY REFERENCES farms(id), state jsonb NOT NULL DEFAULT '{"sources":[],"markers":[],"plans":[],"templates":[],"assignments":[],"submissions":[],"reviews":[]}'::jsonb,
  version integer NOT NULL DEFAULT 1, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS media_objects (
  id uuid PRIMARY KEY, farm_id uuid NOT NULL REFERENCES farms(id), kind text NOT NULL CHECK (kind IN ('photo','audio','export')),
  storage_key text NOT NULL UNIQUE, sha256 text, byte_size bigint, mime_type text, created_at timestamptz NOT NULL DEFAULT now(), verified_at timestamptz
);
INSERT INTO schema_migrations(version) VALUES ('001_initial') ON CONFLICT DO NOTHING;
COMMIT;
