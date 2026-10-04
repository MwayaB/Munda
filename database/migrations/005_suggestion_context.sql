BEGIN;
ALTER TABLE planner_suggestions ADD COLUMN IF NOT EXISTS goal_statement text;
CREATE TABLE IF NOT EXISTS suggested_plan_tasks (
  suggestion_id uuid NOT NULL REFERENCES planner_suggestions(id) ON DELETE CASCADE,
  id text NOT NULL,
  position integer NOT NULL,
  title text NOT NULL,
  uncertainty text NOT NULL,
  report_prompt text NOT NULL,
  trigger_text text NOT NULL,
  suggested_place text NOT NULL,
  depends_on text[] NOT NULL DEFAULT '{}',
  decision text NOT NULL CHECK(decision IN ('undecided','accepted','dismissed')),
  task_id uuid,
  PRIMARY KEY(suggestion_id,id)
);
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS suggestion_task_id text;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS decision_purpose text;
ALTER TABLE submissions ADD COLUMN IF NOT EXISTS place_label text;
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS feedback_audio_uri text;
ALTER TABLE reviews DROP CONSTRAINT IF EXISTS reviews_check;
ALTER TABLE reviews ADD CONSTRAINT reviews_check CHECK (NOT shared OR feedback_media_id IS NOT NULL OR feedback_audio_uri IS NOT NULL);
ALTER TABLE insights ALTER COLUMN farm_context_version DROP NOT NULL;
ALTER TABLE submission_transcriptions ALTER COLUMN source_media_id DROP NOT NULL;
ALTER TABLE submission_transcriptions ADD COLUMN IF NOT EXISTS source_audio_uri text;
CREATE INDEX IF NOT EXISTS submissions_context_place ON submissions(farm_id, place_id, captured_at DESC);
CREATE INDEX IF NOT EXISTS tasks_context_place ON tasks(farm_id, place_id, status);
CREATE INDEX IF NOT EXISTS insights_context_farm ON insights(farm_id, status, created_at DESC);
CREATE TABLE IF NOT EXISTS suggestion_evaluations (
  farm_id uuid NOT NULL REFERENCES farms(id), submission_id uuid NOT NULL,
  status text NOT NULL CHECK(status IN ('completed','failed')),
  updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(farm_id,submission_id)
);
INSERT INTO schema_migrations(version) VALUES ('005_suggestion_context') ON CONFLICT DO NOTHING;
COMMIT;
