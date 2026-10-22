BEGIN;
-- Mirror established provenance without reselecting forecasts or changing completed reviews.
LOCK TABLE farm_work_states,submissions,weather_snapshots IN SHARE ROW EXCLUSIVE MODE;
CREATE TEMP TABLE observation_weather_backfill ON COMMIT DROP AS
SELECT (item->>'id')::uuid AS id,w.farm_id,(item->>'weatherSnapshotId')::uuid AS weather_snapshot_id
FROM farm_work_states w
CROSS JOIN LATERAL jsonb_array_elements(COALESCE(w.state->'submissions','[]'::jsonb)) item;
ALTER TABLE observation_weather_backfill ADD PRIMARY KEY(id);
DO $$ BEGIN
  IF EXISTS (
    SELECT 1 FROM observation_weather_backfill b LEFT JOIN weather_snapshots w ON w.id=b.weather_snapshot_id
    LEFT JOIN submissions s ON s.id=b.id
    WHERE b.weather_snapshot_id IS NOT NULL AND
      (w.id IS NULL OR w.farm_id<>b.farm_id OR s.id IS NULL OR s.farm_id<>b.farm_id)
  ) THEN
    RAISE EXCEPTION 'Observation weather provenance has missing or cross-farm references; reconcile before migration';
  END IF;
  IF EXISTS (
    SELECT 1 FROM submissions s LEFT JOIN observation_weather_backfill b ON b.id=s.id
    WHERE s.weather_snapshot_id IS NOT NULL AND
      (b.id IS NULL OR s.farm_id<>b.farm_id OR s.weather_snapshot_id IS DISTINCT FROM b.weather_snapshot_id)
  ) THEN
    RAISE EXCEPTION 'Relational observation weather disagrees with compatibility state; reconcile before migration';
  END IF;
END $$;
UPDATE submissions s SET weather_snapshot_id=b.weather_snapshot_id
FROM observation_weather_backfill b WHERE s.id=b.id AND s.farm_id=b.farm_id
AND s.weather_snapshot_id IS DISTINCT FROM b.weather_snapshot_id;
INSERT INTO schema_migrations(version) VALUES ('008_observation_weather_links');
COMMIT;
