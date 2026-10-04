BEGIN;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS voice_transcripts jsonb NOT NULL DEFAULT '{}';
INSERT INTO schema_migrations(version) VALUES ('006_planner_voice') ON CONFLICT DO NOTHING;
COMMIT;
