BEGIN;
CREATE TABLE IF NOT EXISTS planner_setup_states (
  farm_id uuid PRIMARY KEY REFERENCES farms(id),
  setup jsonb NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);
INSERT INTO schema_migrations(version) VALUES ('002_planner_setup') ON CONFLICT DO NOTHING;
COMMIT;
