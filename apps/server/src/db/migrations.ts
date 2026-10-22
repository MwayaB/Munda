import { readFile } from 'node:fs/promises';
import type pg from 'pg';

export const migrationNames = [
  '001_initial',
  '002_planner_setup',
  '003_sync_protocol',
  '004_normalized_current_state',
  '005_suggestion_context',
  '006_planner_voice',
  '007_reference_state',
  '008_observation_weather_links',
];
// Minimal preflight for the schema this transition depends on. Ambiguous schemas are rejected,
// never adopted or replayed. This is not a schema repair or historical migration importer.
const requiredColumns = [
  [
    'farms.id',
    'farms.profile',
    'farms.version',
    'farm_work_states.state',
    'farm_work_states.version',
    'device_events.payload',
    'media_objects.id',
    'audit_events.id',
    'farm_corrections.id',
  ],
  ['planner_setup_states.version'],
  ['farm_changes.cursor', 'farm_changes.payload'],
  [
    'farm_people.role',
    'farm_places.id',
    'place_identifiers.value',
    'sources.notes',
    'markers.status',
    'weather_snapshots.forecast',
    'plans.id',
    'tasks.id',
    'assignment_snapshots.snapshot',
    'operator_deliveries.status',
    'provenance_links.source_ref',
    'submissions.id',
    'reviews.id',
    'insights.id',
  ],
  [
    'suggested_plan_tasks.decision',
    'tasks.suggestion_task_id',
    'tasks.decision_purpose',
    'submissions.place_label',
    'reviews.feedback_audio_uri',
    'submission_transcriptions.source_audio_uri',
    'suggestion_evaluations.status',
  ],
  ['tasks.voice_transcripts'],
  ['sources.storage_position', 'markers.storage_position', 'weather_snapshots.storage_position'],
  ['submissions.weather_snapshot_id'],
];

export async function runMigrations(client: pg.Client, limit = migrationNames.length) {
  await client.query("SELECT pg_advisory_lock(hashtext('munda.schema_migrations'))");
  try {
    const tables = await client.query<{ name: string }>(
      'SELECT tablename AS name FROM pg_tables WHERE schemaname=current_schema()',
    );
    const hasLedger = tables.rows.some((row) => row.name === 'schema_migrations');
    if (!hasLedger && tables.rows.length)
      throw new Error('Existing schema has no migration ledger; inspect it before migration');
    const recorded = hasLedger
      ? (
          await client.query<{ version: string }>(
            'SELECT version FROM schema_migrations ORDER BY version',
          )
        ).rows.map((row) => row.version)
      : [];
    if (!recorded.length && tables.rows.some((row) => row.name !== 'schema_migrations'))
      throw new Error('Existing schema has an empty migration ledger; inspect it before migration');
    if (recorded.some((name, index) => name !== migrationNames[index]))
      throw new Error('Migration ledger is unknown or non-contiguous; inspect it before migration');
    const columns = await client.query<{ key: string }>(
      "SELECT table_name || '.' || column_name AS key FROM information_schema.columns WHERE table_schema=current_schema()",
    );
    const present = new Set(columns.rows.map((row) => row.key));
    for (let index = 0; index < recorded.length; index++) {
      for (const key of requiredColumns[index]!) {
        if (!present.has(key))
          throw new Error(`Recorded migration ${recorded[index]} is missing ${key}`);
      }
    }
    if (recorded.length >= 4) {
      // Compare PostgreSQL's canonical check expression, not just the constraint name.
      // Equivalent but hand-modified definitions require inspection rather than silent adoption.
      const statuses =
        recorded.length >= 7
          ? ['planned', 'installation_assigned', 'active', 'replaced', 'retired']
          : ['planned', 'active', 'retired', 'failed'];
      const expected = `(status = ANY (ARRAY[${statuses.map((status) => `'${status}'::text`).join(', ')}]))`;
      const marker = await client.query<{ expression: string; valid: boolean }>(`
        SELECT pg_get_expr(conbin,conrelid) AS expression,
          convalidated AND NOT condeferrable AS valid
        FROM pg_constraint
        WHERE conrelid=to_regclass('markers') AND conname='markers_status_check' AND contype='c'`);
      if (
        marker.rows.length !== 1 ||
        !marker.rows[0]!.valid ||
        marker.rows[0]!.expression !== expected
      )
        throw new Error(
          'Recorded normalized schema has an unexpected markers_status_check definition',
        );
      const weather = await client.query<{ valid: boolean }>(`
        SELECT convalidated AND NOT condeferrable AND confupdtype='a' AND confdeltype='a'
          AND confmatchtype='s' AND confrelid=to_regclass('weather_snapshots')
          AND conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=to_regclass('submissions') AND attname='weather_snapshot_id')]::smallint[]
          AND confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=to_regclass('weather_snapshots') AND attname='id')]::smallint[] AS valid
        FROM pg_constraint
        WHERE conrelid=to_regclass('submissions') AND conname='submissions_weather_snapshot_fk' AND contype='f'`);
      if (weather.rows.length !== 1 || !weather.rows[0]!.valid)
        throw new Error(
          'Recorded normalized schema has an unexpected submissions_weather_snapshot_fk definition',
        );
    }
    for (const name of migrationNames.slice(recorded.length, limit)) {
      try {
        await client.query(
          await readFile(
            new URL(`../../../../database/migrations/${name}.sql`, import.meta.url),
            'utf8',
          ),
        );
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }
  } finally {
    await client.query("SELECT pg_advisory_unlock(hashtext('munda.schema_migrations'))");
  }
}
