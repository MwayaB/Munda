BEGIN;
-- Freeze compatibility state and reference rows while checking and backfilling.
LOCK TABLE farm_work_states,sources,markers,weather_snapshots IN ACCESS EXCLUSIVE MODE;
-- Reject unsupported lifecycle values; failed is not synonymous with replaced.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM markers WHERE status NOT IN ('planned','installation_assigned','active','replaced','retired')) THEN
    RAISE EXCEPTION 'Unsupported existing marker status: explicit lifecycle resolution required';
  END IF;
END $$;
ALTER TABLE markers DROP CONSTRAINT markers_status_check;
ALTER TABLE markers ADD CONSTRAINT markers_status_check
  CHECK (status IN ('planned','installation_assigned','active','replaced','retired'));

ALTER TABLE sources ADD COLUMN storage_position integer NOT NULL DEFAULT 0 CHECK(storage_position >= 0);
CREATE TEMP TABLE backfill_sources ON COMMIT DROP AS
SELECT (item->>'id')::uuid AS id,
w.farm_id AS farm_id,
(item->>'title')::text AS title,
(item->>'url')::text AS url,
(item->>'notes')::text AS notes,
(item->>'capturedAt')::timestamptz AS captured_at,(ordinality-1)::integer AS storage_position
FROM farm_work_states w CROSS JOIN LATERAL jsonb_array_elements(COALESCE(w.state->'sources','[]'::jsonb)) WITH ORDINALITY AS entry(item,ordinality);
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM sources t LEFT JOIN backfill_sources b ON b.id=t.id WHERE b.id IS NULL OR t.id IS DISTINCT FROM b.id OR t.farm_id IS DISTINCT FROM b.farm_id OR t.title IS DISTINCT FROM b.title OR t.url IS DISTINCT FROM b.url OR t.notes IS DISTINCT FROM b.notes OR t.captured_at IS DISTINCT FROM b.captured_at) THEN
    RAISE EXCEPTION 'sources disagrees with compatibility state; reconcile before migration';
  END IF;
END $$;
-- Reject duplicate identities rather than silently losing an aggregate entry.
ALTER TABLE backfill_sources ADD PRIMARY KEY(id);
INSERT INTO sources(id,farm_id,title,url,notes,captured_at,storage_position) SELECT id,farm_id,title,url,notes,captured_at,storage_position FROM backfill_sources ON CONFLICT(id) DO NOTHING;
UPDATE sources t SET storage_position=b.storage_position FROM backfill_sources b WHERE t.id=b.id;

ALTER TABLE markers ADD COLUMN storage_position integer NOT NULL DEFAULT 0 CHECK(storage_position >= 0);
CREATE TEMP TABLE backfill_markers ON COMMIT DROP AS
SELECT (item->>'id')::uuid AS id,
w.farm_id AS farm_id,
(item->>'placeId')::uuid AS place_id,
(item->>'label')::text AS local_label,
(item->>'recipe')::text AS fabrication_recipe,
(item->>'expectedDurability')::text AS expected_durability,
(item->>'status')::text AS status,
(item->>'installedAt')::timestamptz AS installed_at,
(item->>'createdAt')::timestamptz AS created_at,(ordinality-1)::integer AS storage_position
FROM farm_work_states w CROSS JOIN LATERAL jsonb_array_elements(COALESCE(w.state->'markers','[]'::jsonb)) WITH ORDINALITY AS entry(item,ordinality);
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM markers t LEFT JOIN backfill_markers b ON b.id=t.id WHERE b.id IS NULL OR t.id IS DISTINCT FROM b.id OR t.farm_id IS DISTINCT FROM b.farm_id OR t.place_id IS DISTINCT FROM b.place_id OR t.local_label IS DISTINCT FROM b.local_label OR t.fabrication_recipe IS DISTINCT FROM b.fabrication_recipe OR t.expected_durability IS DISTINCT FROM b.expected_durability OR t.status IS DISTINCT FROM b.status OR t.installed_at IS DISTINCT FROM b.installed_at OR t.created_at IS DISTINCT FROM b.created_at) THEN
    RAISE EXCEPTION 'markers disagrees with compatibility state; reconcile before migration';
  END IF;
END $$;
-- Reject duplicate identities rather than silently losing an aggregate entry.
ALTER TABLE backfill_markers ADD PRIMARY KEY(id);
INSERT INTO markers(id,farm_id,place_id,local_label,fabrication_recipe,expected_durability,status,installed_at,created_at,storage_position) SELECT id,farm_id,place_id,local_label,fabrication_recipe,expected_durability,status,installed_at,created_at,storage_position FROM backfill_markers ON CONFLICT(id) DO NOTHING;
UPDATE markers t SET storage_position=b.storage_position FROM backfill_markers b WHERE t.id=b.id;

ALTER TABLE weather_snapshots ADD COLUMN storage_position integer NOT NULL DEFAULT 0 CHECK(storage_position >= 0);
CREATE TEMP TABLE backfill_weather_snapshots ON COMMIT DROP AS
SELECT (item->>'id')::uuid AS id,
w.farm_id AS farm_id,
(item->>'provider')::text AS provider,
(item->>'model')::text AS model,
(item->>'issueTime')::timestamptz AS issue_time,
(item->>'validFrom')::date AS valid_from,
(item->>'validTo')::date AS valid_to,
(item->>'retrievedAt')::timestamptz AS retrieved_at,
item->'forecast' AS forecast,(ordinality-1)::integer AS storage_position
FROM farm_work_states w CROSS JOIN LATERAL jsonb_array_elements(COALESCE(w.state->'weatherSnapshots','[]'::jsonb)) WITH ORDINALITY AS entry(item,ordinality);
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM weather_snapshots t LEFT JOIN backfill_weather_snapshots b ON b.id=t.id WHERE b.id IS NULL OR t.id IS DISTINCT FROM b.id OR t.farm_id IS DISTINCT FROM b.farm_id OR t.provider IS DISTINCT FROM b.provider OR t.model IS DISTINCT FROM b.model OR t.issue_time IS DISTINCT FROM b.issue_time OR t.valid_from IS DISTINCT FROM b.valid_from OR t.valid_to IS DISTINCT FROM b.valid_to OR t.retrieved_at IS DISTINCT FROM b.retrieved_at OR t.forecast IS DISTINCT FROM b.forecast) THEN
    RAISE EXCEPTION 'weather_snapshots disagrees with compatibility state; reconcile before migration';
  END IF;
END $$;
-- Reject duplicate identities rather than silently losing an aggregate entry.
ALTER TABLE backfill_weather_snapshots ADD PRIMARY KEY(id);
INSERT INTO weather_snapshots(id,farm_id,provider,model,issue_time,valid_from,valid_to,retrieved_at,forecast,storage_position) SELECT id,farm_id,provider,model,issue_time,valid_from,valid_to,retrieved_at,forecast,storage_position FROM backfill_weather_snapshots ON CONFLICT(id) DO NOTHING;
UPDATE weather_snapshots t SET storage_position=b.storage_position FROM backfill_weather_snapshots b WHERE t.id=b.id;

INSERT INTO schema_migrations(version) VALUES ('007_reference_state');
COMMIT;
