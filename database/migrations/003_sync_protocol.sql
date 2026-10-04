BEGIN;

CREATE TABLE IF NOT EXISTS farm_changes (
  cursor bigserial PRIMARY KEY,
  farm_id uuid NOT NULL REFERENCES farms(id),
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  operation text NOT NULL CHECK (operation IN ('upsert', 'delete')),
  payload jsonb,
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS farm_changes_farm_cursor ON farm_changes(farm_id, cursor);

CREATE INDEX IF NOT EXISTS device_events_command_lookup
  ON device_events(farm_id, device_id, id);

INSERT INTO schema_migrations(version) VALUES ('003_sync_protocol') ON CONFLICT DO NOTHING;
COMMIT;
