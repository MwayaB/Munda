BEGIN;

-- Canonical profile state. During repository transition, the original JSONB columns remain only
-- as a compatibility source; these tables are the target current-state authority.
ALTER TABLE farms
  ADD COLUMN IF NOT EXISTS description text,
  ADD COLUMN IF NOT EXISTS planner_language text,
  ADD COLUMN IF NOT EXISTS operator_language text;

CREATE TABLE IF NOT EXISTS farm_people (
  farm_id uuid NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('planner', 'operator')),
  label text NOT NULL,
  language text NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  PRIMARY KEY (farm_id, role)
);

CREATE TABLE IF NOT EXISTS farm_places (
  id uuid PRIMARY KEY,
  farm_id uuid NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
  parent_place_id uuid REFERENCES farm_places(id),
  place_type text NOT NULL,
  location_description text,
  latitude double precision CHECK (latitude BETWEEN -90 AND 90),
  longitude double precision CHECK (longitude BETWEEN -180 AND 180),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  valid_from timestamptz NOT NULL,
  valid_to timestamptz
);
CREATE INDEX IF NOT EXISTS farm_places_active ON farm_places(farm_id) WHERE valid_to IS NULL;

CREATE TABLE IF NOT EXISTS place_identifiers (
  id uuid PRIMARY KEY,
  farm_id uuid NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
  place_id uuid NOT NULL REFERENCES farm_places(id) ON DELETE CASCADE,
  identifier_type text NOT NULL CHECK (
    identifier_type IN ('local_name', 'short_code', 'spoken_descriptor', 'legacy_name')
  ),
  value text NOT NULL,
  language text,
  is_primary boolean NOT NULL DEFAULT false,
  valid_from timestamptz NOT NULL,
  valid_to timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS place_short_code_active
  ON place_identifiers(farm_id, lower(value))
  WHERE identifier_type = 'short_code' AND valid_to IS NULL;

CREATE TABLE IF NOT EXISTS crop_catalog (
  id uuid PRIMARY KEY,
  canonical_name text NOT NULL UNIQUE,
  scientific_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS farm_crop_presences (
  id uuid PRIMARY KEY,
  farm_id uuid NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
  crop_id uuid NOT NULL REFERENCES crop_catalog(id),
  place_id uuid REFERENCES farm_places(id),
  recorded_name text NOT NULL,
  variety_value text,
  variety_state text NOT NULL CHECK (variety_state IN ('confirmed', 'approximate', 'unknown')),
  stage_value text,
  planting_date date,
  planting_date_state text NOT NULL CHECK (
    planting_date_state IN ('confirmed', 'approximate', 'unknown')
  ),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  valid_from timestamptz NOT NULL,
  valid_to timestamptz
);
CREATE INDEX IF NOT EXISTS farm_crop_presences_active
  ON farm_crop_presences(farm_id, crop_id, place_id) WHERE valid_to IS NULL;

CREATE TABLE IF NOT EXISTS livestock_catalog (
  id uuid PRIMARY KEY,
  canonical_name text NOT NULL UNIQUE,
  species_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS farm_livestock_presences (
  id uuid PRIMARY KEY,
  farm_id uuid NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
  livestock_id uuid NOT NULL REFERENCES livestock_catalog(id),
  place_id uuid REFERENCES farm_places(id),
  recorded_name text NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  valid_from timestamptz NOT NULL,
  valid_to timestamptz
);
CREATE INDEX IF NOT EXISTS farm_livestock_presences_active
  ON farm_livestock_presences(farm_id, livestock_id, place_id) WHERE valid_to IS NULL;

CREATE TABLE IF NOT EXISTS livestock_groups (
  id uuid PRIMARY KEY,
  farm_id uuid NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
  livestock_presence_id uuid NOT NULL REFERENCES farm_livestock_presences(id),
  place_id uuid REFERENCES farm_places(id),
  local_identifier text,
  count integer CHECK (count >= 0),
  count_state text NOT NULL CHECK (count_state IN ('confirmed', 'approximate', 'unknown')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  valid_from timestamptz NOT NULL,
  valid_to timestamptz
);

CREATE TABLE IF NOT EXISTS animals (
  id uuid PRIMARY KEY,
  farm_id uuid NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
  livestock_presence_id uuid NOT NULL REFERENCES farm_livestock_presences(id),
  livestock_group_id uuid REFERENCES livestock_groups(id),
  local_identifier text NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  valid_from timestamptz NOT NULL,
  valid_to timestamptz,
  UNIQUE (farm_id, local_identifier)
);

CREATE TABLE IF NOT EXISTS farm_seasons (
  id uuid PRIMARY KEY,
  farm_id uuid NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
  direction text NOT NULL,
  reference_date date NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  valid_from timestamptz NOT NULL,
  valid_to timestamptz
);

CREATE TABLE IF NOT EXISTS sources (
  id uuid PRIMARY KEY,
  farm_id uuid NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
  title text NOT NULL,
  url text,
  notes text NOT NULL,
  captured_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS markers (
  id uuid PRIMARY KEY,
  farm_id uuid NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
  place_id uuid REFERENCES farm_places(id),
  local_label text NOT NULL,
  fabrication_recipe text NOT NULL,
  expected_durability text NOT NULL,
  status text NOT NULL CHECK (status IN ('planned', 'active', 'retired', 'failed')),
  installed_at timestamptz,
  created_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0)
);

CREATE TABLE IF NOT EXISTS plans (
  id uuid PRIMARY KEY,
  farm_id uuid NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
  goal_statement text NOT NULL,
  season text NOT NULL,
  title text NOT NULL,
  risk_note text,
  status text NOT NULL CHECK (status IN ('draft', 'approved', 'completed', 'superseded')),
  source text NOT NULL CHECK (source IN ('manual', 'ai_suggested')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL,
  approved_at timestamptz,
  CHECK ((status = 'draft' AND approved_at IS NULL) OR source = 'manual' OR approved_at IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS plan_actions (
  plan_id uuid NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  position integer NOT NULL CHECK (position >= 0),
  action text NOT NULL,
  PRIMARY KEY (plan_id, position)
);

CREATE TABLE IF NOT EXISTS planner_suggestions (
  id uuid PRIMARY KEY,
  farm_id uuid NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
  plan_title text NOT NULL,
  title text NOT NULL,
  reason text NOT NULL,
  trigger_text text NOT NULL,
  instrument_kind text,
  suggested_place text NOT NULL,
  report_prompt text NOT NULL,
  status text NOT NULL CHECK (status IN ('awaiting_review', 'saved', 'dismissed')),
  context_key text,
  created_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS tasks (
  id uuid PRIMARY KEY,
  farm_id uuid NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
  plan_id uuid REFERENCES plans(id),
  suggestion_id uuid REFERENCES planner_suggestions(id),
  place_id uuid NOT NULL REFERENCES farm_places(id),
  title text NOT NULL,
  subject text NOT NULL,
  instrument_kind text,
  due_date date,
  instruction_audio_uri text NOT NULL,
  instruction_recording_id uuid NOT NULL,
  report_prompt_audio_uri text NOT NULL,
  report_prompt_recording_id uuid NOT NULL,
  minimum_photos integer NOT NULL CHECK (minimum_photos > 0),
  marker_required boolean NOT NULL,
  performer_required boolean NOT NULL,
  origin text NOT NULL CHECK (origin IN ('manual', 'ai_suggested')),
  status text NOT NULL CHECK (
    status IN ('draft', 'waiting_for_sync', 'in_field', 'needs_review', 'completed')
  ),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL
);

-- One ordered link model records the inputs behind plans, tasks, suggestions, insights,
-- and observations. It is intentionally polymorphic: a database foreign key cannot point
-- at more than one subject table. The owning write path must validate the subject first.
CREATE TABLE IF NOT EXISTS provenance_links (
  id uuid PRIMARY KEY,
  farm_id uuid NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
  subject_type text NOT NULL CHECK (
    subject_type IN ('plan', 'task', 'suggestion', 'insight', 'observation')
  ),
  subject_id uuid NOT NULL,
  position integer NOT NULL CHECK (position >= 0),
  source_kind text NOT NULL,
  source_ref text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (subject_type, subject_id, position)
);

CREATE INDEX IF NOT EXISTS provenance_links_farm_subject_index
  ON provenance_links(farm_id, subject_type, subject_id, position);

CREATE TABLE IF NOT EXISTS assignment_snapshots (
  task_id uuid PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
  snapshot jsonb NOT NULL,
  snapshot_version integer NOT NULL CHECK (snapshot_version > 0),
  assigned_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS planner_updates (
  id uuid PRIMARY KEY,
  farm_id uuid NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
  title text NOT NULL,
  context text NOT NULL,
  audio_uri text NOT NULL,
  recording_id uuid NOT NULL,
  shared_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS submissions (
  id uuid PRIMARY KEY,
  farm_id uuid NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('assigned', 'unplanned')),
  task_id uuid REFERENCES tasks(id),
  place_id uuid NOT NULL REFERENCES farm_places(id),
  marker_id uuid REFERENCES markers(id),
  operator_label text NOT NULL,
  actual_performer text NOT NULL,
  assignment_snapshot jsonb,
  captured_at timestamptz NOT NULL,
  weather_snapshot_id uuid,
  CHECK ((kind = 'unplanned' AND task_id IS NULL) OR (kind = 'assigned' AND task_id IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS submission_media (
  submission_id uuid NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
  media_id uuid NOT NULL REFERENCES media_objects(id),
  place_id uuid REFERENCES farm_places(id),
  marker_label text,
  captured_at timestamptz NOT NULL,
  PRIMARY KEY (submission_id, media_id)
);

CREATE TABLE IF NOT EXISTS submission_transcriptions (
  id uuid PRIMARY KEY,
  submission_id uuid NOT NULL UNIQUE REFERENCES submissions(id) ON DELETE CASCADE,
  source_media_id uuid NOT NULL REFERENCES media_objects(id),
  source_language text NOT NULL,
  output_language text NOT NULL,
  machine_text text NOT NULL,
  provider text NOT NULL,
  model text NOT NULL,
  transcribed_by text,
  created_at timestamptz NOT NULL,
  confirmed_text text,
  confirmed_by text,
  confirmed_at timestamptz,
  CHECK (
    (confirmed_text IS NULL AND confirmed_by IS NULL AND confirmed_at IS NULL)
    OR (confirmed_text IS NOT NULL AND confirmed_by IS NOT NULL AND confirmed_at IS NOT NULL)
  )
);

CREATE TABLE IF NOT EXISTS reviews (
  id uuid PRIMARY KEY,
  farm_id uuid NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
  submission_id uuid NOT NULL UNIQUE REFERENCES submissions(id),
  evidence_sufficient boolean NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('accepted', 'follow_up', 'rejected')),
  note text,
  shared boolean NOT NULL DEFAULT false,
  feedback_media_id uuid REFERENCES media_objects(id),
  reviewed_at timestamptz NOT NULL,
  CHECK (NOT shared OR feedback_media_id IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS evidence_requests (
  id uuid PRIMARY KEY,
  farm_id uuid NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
  task_id uuid REFERENCES tasks(id),
  submission_id uuid REFERENCES submissions(id),
  reason text NOT NULL,
  guidance_audio_uri text NOT NULL,
  recording_id uuid NOT NULL,
  requested_at timestamptz NOT NULL,
  status text NOT NULL CHECK (status IN ('waiting_for_sync', 'in_field', 'fulfilled')),
  CHECK (task_id IS NOT NULL OR submission_id IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS insights (
  id uuid PRIMARY KEY,
  farm_id uuid NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
  source_plan_id uuid NOT NULL UNIQUE REFERENCES plans(id),
  title text NOT NULL,
  summary text NOT NULL,
  source_place text NOT NULL,
  support_label text NOT NULL,
  status text NOT NULL CHECK (status IN ('awaiting_validation', 'validated')),
  provider text NOT NULL,
  model text NOT NULL,
  farm_context_version integer NOT NULL CHECK (farm_context_version > 0),
  created_at timestamptz NOT NULL,
  validated_at timestamptz,
  CHECK ((status = 'awaiting_validation' AND validated_at IS NULL) OR status = 'validated')
);

CREATE TABLE IF NOT EXISTS insight_tasks (
  insight_id uuid NOT NULL REFERENCES insights(id) ON DELETE CASCADE,
  task_id uuid NOT NULL REFERENCES tasks(id),
  PRIMARY KEY (insight_id, task_id)
);

CREATE TABLE IF NOT EXISTS insight_submissions (
  insight_id uuid NOT NULL REFERENCES insights(id) ON DELETE CASCADE,
  submission_id uuid NOT NULL REFERENCES submissions(id),
  PRIMARY KEY (insight_id, submission_id)
);

CREATE TABLE IF NOT EXISTS insight_updates (
  insight_id uuid PRIMARY KEY REFERENCES insights(id) ON DELETE CASCADE,
  title text NOT NULL,
  context text NOT NULL,
  audio_uri text NOT NULL,
  recording_id uuid NOT NULL,
  shared_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS operator_deliveries (
  id uuid PRIMARY KEY,
  farm_id uuid NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
  source_type text NOT NULL CHECK (
    source_type IN ('task', 'planner_update', 'review_feedback', 'evidence_request', 'insight_update')
  ),
  source_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('waiting_for_sync', 'delivered', 'heard')),
  created_at timestamptz NOT NULL,
  delivered_at timestamptz,
  heard_at timestamptz,
  UNIQUE (source_type, source_id)
);
CREATE INDEX IF NOT EXISTS operator_deliveries_pending
  ON operator_deliveries(farm_id, created_at) WHERE status = 'waiting_for_sync';

CREATE TABLE IF NOT EXISTS weather_snapshots (
  id uuid PRIMARY KEY,
  farm_id uuid NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
  provider text NOT NULL,
  model text NOT NULL,
  issue_time timestamptz NOT NULL,
  valid_from date NOT NULL,
  valid_to date NOT NULL,
  retrieved_at timestamptz NOT NULL,
  forecast jsonb NOT NULL,
  UNIQUE (farm_id, provider, model, retrieved_at)
);
ALTER TABLE submissions
  ADD CONSTRAINT submissions_weather_snapshot_fk
  FOREIGN KEY (weather_snapshot_id) REFERENCES weather_snapshots(id);

INSERT INTO schema_migrations(version)
VALUES ('004_normalized_current_state')
ON CONFLICT DO NOTHING;

COMMIT;
