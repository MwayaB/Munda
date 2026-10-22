import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runMigrations } from '../db/migrations.js';
import { WorkRepository } from './work-repository.js';
import {
  forecastFixture,
  saveWeatherObservation,
  weatherFarmFixture,
} from './weather-linking.fixtures.js';
import { VersionConflictError } from './farm-repository.js';
import { MarkerSchema, SyncRequestSchema, type WeatherForecast } from '@munda/contracts';

const url = process.env.MUNDA_TEST_DATABASE_URL;
// Explicit test connection only. Each test owns a random schema, never application tables.
describe.skipIf(!url)('reference storage / real PostgreSQL', () => {
  let admin: pg.Client;
  let client: pg.Client;
  let connection: string;
  let schema: string;
  const pools = new Map<WorkRepository, pg.Pool>();
  const farmId = randomUUID();
  const placeId = randomUUID();
  const capturedAt = '2026-10-04T10:00:00.000Z';
  const source = {
    id: randomUUID(),
    farmId,
    title: 'Fabrication guidance',
    url: null,
    notes: 'Use local materials',
    capturedAt,
  };
  const marker = {
    id: randomUUID(),
    farmId,
    placeId,
    label: 'Lower field',
    recipe: 'Paint a stake',
    expectedDurability: 'One season',
    status: 'planned' as const,
    installedAt: null,
    createdAt: capturedAt,
  };
  const forecast: WeatherForecast = {
    location: { label: 'Farm', latitude: -15, longitude: 35, timezone: 'Africa/Blantyre' },
    days: [
      {
        date: '2026-10-04',
        temperatureMaxC: 28,
        temperatureMinC: 18,
        precipitationProbabilityPercent: 30,
        precipitationMm: 2,
        weatherCode: 61,
        condition: 'Rain',
      },
    ],
    source: { provider: 'Open-Meteo', model: 'Best match', retrievedAt: capturedAt },
  };
  const weather = {
    id: randomUUID(),
    farmId,
    provider: forecast.source.provider,
    model: forecast.source.model,
    issueTime: capturedAt,
    validFrom: '2026-10-04',
    validTo: '2026-10-04',
    retrievedAt: capturedAt,
    forecast,
  };
  const work = (options: pg.PoolConfig = {}) => {
    const ownedPool = new pg.Pool({ connectionString: connection, ...options });
    const repository = new WorkRepository(ownedPool);
    pools.set(repository, ownedPool);
    return repository;
  };
  const pool = (repository: WorkRepository) => pools.get(repository)!;
  // Delay only promise-based aggregate reads; preserve pg's callback query API unchanged.
  function afterSnapshot(repository: WorkRepository, action: () => Promise<void>) {
    pool(repository).on('connect', (acquired) => {
      acquired.query = new Proxy(acquired.query, {
        apply(target, receiver, args) {
          const result = Reflect.apply(target, receiver, args);
          if (typeof args[0] === 'string' && args[0].startsWith('SELECT state,version')) {
            return Promise.resolve(result).then(async (value) => {
              await action();
              return value;
            });
          }
          return result;
        },
      });
    });
  }
  async function seed() {
    await client.query(
      "INSERT INTO farms(id,name,country_code,locality,profile,version,created_at,updated_at) VALUES($1,'Test','MW','Test','{}',1,now(),now())",
      [farmId],
    );
    await client.query(
      "INSERT INTO farm_places(id,farm_id,place_type,valid_from) VALUES($1,$2,'field',now())",
      [placeId, farmId],
    );
  }
  async function legacy() {
    await runMigrations(client, 6);
    await seed();
    await client.query('INSERT INTO farm_work_states(farm_id,state) VALUES($1,$2)', [
      farmId,
      JSON.stringify({ sources: [source], markers: [marker], weatherSnapshots: [weather] }),
    ]);
  }
  beforeEach(async () => {
    admin = new pg.Client({ connectionString: url });
    await admin.connect();
    schema = `munda_test_${randomUUID().replaceAll('-', '')}`;
    await admin.query(`CREATE SCHEMA ${schema}`);
    const parsed = new URL(url!);
    parsed.searchParams.set('options', `-c search_path=${schema}`);
    connection = parsed.toString();
    client = new pg.Client({ connectionString: connection });
    await client.connect();
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    const ownedPools = [...pools.values()];
    pools.clear();
    await Promise.all(ownedPools.map((ownedPool) => ownedPool.end()));
    await client.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  });

  it('installs fresh schema and reruns without changing migration timestamps', async () => {
    await runMigrations(client);
    const before = (await client.query('SELECT * FROM schema_migrations ORDER BY version')).rows;
    await runMigrations(client);
    expect((await client.query('SELECT * FROM schema_migrations ORDER BY version')).rows).toEqual(
      before,
    );
    expect(before).toHaveLength(8);
  });
  it('refuses an existing schema without a ledger without adopting it', async () => {
    await client.query('CREATE TABLE existing_data(value text)');
    await expect(runMigrations(client)).rejects.toThrow('no migration ledger');
    expect(
      (await client.query("SELECT to_regclass('schema_migrations') AS ledger")).rows[0].ledger,
    ).toBeNull();
  });
  it('refuses recorded migrations with missing schema', async () => {
    await runMigrations(client, 6);
    await client.query('ALTER TABLE tasks DROP COLUMN voice_transcripts');
    await expect(runMigrations(client)).rejects.toThrow('missing tasks.voice_transcripts');
    expect(
      (await client.query('SELECT count(*)::int AS count FROM schema_migrations')).rows[0].count,
    ).toBe(6);
  });
  it('backfills exact values and insertion order, preserves aggregate, and reruns safely', async () => {
    await legacy();
    const earlier = { ...source, id: randomUUID(), capturedAt: '2020-01-01T00:00:00.000Z' };
    await client.query(
      "UPDATE farm_work_states SET state=jsonb_set(state,'{sources}',$2) WHERE farm_id=$1",
      [farmId, JSON.stringify([source, earlier])],
    );
    const before = (await client.query('SELECT * FROM farm_work_states')).rows;
    await runMigrations(client);
    expect(await work().get(farmId)).toMatchObject({
      sources: [source, earlier],
      markers: [marker],
      weatherSnapshots: [weather],
    });
    expect((await client.query('SELECT * FROM farm_work_states')).rows).toEqual(before);
    await runMigrations(client);
    expect((await client.query('SELECT count(*)::int AS count FROM sources')).rows[0].count).toBe(
      2,
    );
  });
  it.each(['sources', 'markers', 'weatherSnapshots'] as const)(
    'rejects duplicate %s identities without recording or partially applying migration',
    async (collection) => {
      await legacy();
      const values = { sources: source, markers: marker, weatherSnapshots: weather };
      await client.query('UPDATE farm_work_states SET state=jsonb_set(state,ARRAY[$1],$2)', [
        collection,
        JSON.stringify([values[collection], { ...values[collection], farmId: randomUUID() }]),
      ]);
      const before = (await client.query('SELECT * FROM farm_work_states')).rows;
      await expect(runMigrations(client)).rejects.toMatchObject({ code: '23505' });
      expect((await client.query('SELECT * FROM farm_work_states')).rows).toEqual(before);
      expect(
        (
          await client.query(
            "SELECT count(*)::int AS count FROM schema_migrations WHERE version='007_reference_state'",
          )
        ).rows[0].count,
      ).toBe(0);
      expect(
        (
          await client.query(
            "SELECT count(*)::int AS count FROM information_schema.columns WHERE table_schema=current_schema() AND column_name='storage_position'",
          )
        ).rows[0].count,
      ).toBe(0);
    },
  );
  it.each([6, 7])(
    'rejects a same-name but incorrect marker constraint at migration %s',
    async (version) => {
      await runMigrations(client, version);
      await client.query(
        "ALTER TABLE markers DROP CONSTRAINT markers_status_check; ALTER TABLE markers ADD CONSTRAINT markers_status_check CHECK(status='active')",
      );
      await expect(runMigrations(client)).rejects.toThrow('markers_status_check definition');
    },
  );
  it('rejects an incorrectly defined same-name weather foreign key', async () => {
    await runMigrations(client, 6);
    await client.query(
      'ALTER TABLE submissions DROP CONSTRAINT submissions_weather_snapshot_fk; ALTER TABLE submissions ADD CONSTRAINT submissions_weather_snapshot_fk FOREIGN KEY(weather_snapshot_id) REFERENCES sources(id)',
    );
    await expect(runMigrations(client)).rejects.toThrow(
      'submissions_weather_snapshot_fk definition',
    );
  });
  it('rejects disagreement without overwriting rows or recording the migration', async () => {
    await legacy();
    await client.query(
      'INSERT INTO sources(id,farm_id,title,url,notes,captured_at) VALUES($1,$2,$3,$4,$5,$6)',
      [source.id, farmId, 'Different', null, source.notes, capturedAt],
    );
    await expect(runMigrations(client)).rejects.toThrow('disagrees');
    expect((await client.query('SELECT title FROM sources')).rows[0].title).toBe('Different');
    expect(
      (
        await client.query(
          "SELECT count(*)::int AS count FROM schema_migrations WHERE version='007_reference_state'",
        )
      ).rows[0].count,
    ).toBe(0);
  });
  it('rejects failed markers without redefining their lifecycle', async () => {
    await legacy();
    await client.query(
      'INSERT INTO markers(id,farm_id,place_id,local_label,fabrication_recipe,expected_durability,status,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
      [
        marker.id,
        farmId,
        placeId,
        marker.label,
        marker.recipe,
        marker.expectedDurability,
        'failed',
        capturedAt,
      ],
    );
    await expect(runMigrations(client)).rejects.toThrow('lifecycle resolution');
    expect((await client.query('SELECT status FROM markers')).rows[0].status).toBe('failed');
  });
  it('preserves matching existing rows and accepts every contract marker status', async () => {
    await legacy();
    await client.query(
      'INSERT INTO sources(id,farm_id,title,url,notes,captured_at) VALUES($1,$2,$3,$4,$5,$6)',
      [source.id, farmId, source.title, source.url, source.notes, capturedAt],
    );
    await runMigrations(client);
    for (const status of MarkerSchema.shape.status.options) {
      await client.query('UPDATE markers SET status=$1 WHERE id=$2', [status, marker.id]);
      expect((await work().get(farmId)).markers[0]!.status).toBe(status);
    }
    expect((await client.query('SELECT count(*)::int AS count FROM sources')).rows[0].count).toBe(
      1,
    );
  });
  it('round trips mutations across repositories and keeps aggregate mirrors atomic', async () => {
    await runMigrations(client);
    await seed();
    const first = work();
    const addedSource = await first.addSource(farmId, {
      title: source.title,
      url: source.url,
      notes: source.notes,
    });
    const addedMarker = await first.addMarker(farmId, {
      placeId,
      label: marker.label,
      recipe: marker.recipe,
      expectedDurability: marker.expectedDurability,
    });
    const active = await first.activateMarker(farmId, addedMarker.id);
    const addedWeather = await first.addWeatherSnapshot(farmId, forecast);
    expect(await first.addWeatherSnapshot(farmId, forecast)).toEqual(addedWeather);
    const read = await work().get(farmId);
    expect(read.sources).toEqual([addedSource]);
    expect(read.markers).toEqual([active]);
    expect(read.weatherSnapshots).toEqual([addedWeather]);
    const aggregate = (
      await client.query('SELECT state FROM farm_work_states WHERE farm_id=$1', [farmId])
    ).rows[0].state;
    expect(aggregate.sources).toEqual(read.sources);
    expect(aggregate.markers).toEqual(read.markers);
    expect(aggregate.weatherSnapshots).toEqual(read.weatherSnapshots);
    expect(
      (
        await client.query(
          "SELECT payload FROM farm_changes WHERE entity_type='marker' ORDER BY cursor DESC LIMIT 1",
        )
      ).rows[0].payload,
    ).toEqual(active);
  });
  it('rolls back a public marker mutation with only one pooled connection', async () => {
    await runMigrations(client);
    await seed();
    const repository = work({ max: 1, connectionTimeoutMillis: 500 });
    const added = await repository.addMarker(farmId, {
      placeId,
      label: marker.label,
      recipe: marker.recipe,
      expectedDurability: marker.expectedDurability,
    });
    const before = (await client.query('SELECT * FROM farm_work_states')).rows;
    const feed = (await client.query('SELECT * FROM farm_changes ORDER BY cursor')).rows;
    await client.query(
      `CREATE FUNCTION reject_write() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'forced rollback'; END $$`,
    );
    await client.query(
      'CREATE TRIGGER reject_reference BEFORE UPDATE ON markers FOR EACH ROW EXECUTE FUNCTION reject_write()',
    );
    await expect(repository.activateMarker(farmId, added.id)).rejects.toThrow('forced rollback');
    expect((await client.query('SELECT * FROM farm_work_states')).rows).toEqual(before);
    expect((await client.query('SELECT * FROM farm_changes ORDER BY cursor')).rows).toEqual(feed);
    expect((await repository.get(farmId)).markers).toEqual([added]);
  });
  it('rolls back public sync after feed and ledger inserts with only one pooled connection', async () => {
    await runMigrations(client);
    await seed();
    const repository = work({ max: 1, connectionTimeoutMillis: 500 });
    const notice = await repository.addPlannerNotice(farmId, {
      title: 'Update',
      context: '',
      audioUri: 'media://human',
      recordingId: randomUUID(),
    });
    const before = (await client.query('SELECT * FROM farm_work_states')).rows;
    const feed = (await client.query('SELECT * FROM farm_changes ORDER BY cursor')).rows;
    await client.query(
      `CREATE FUNCTION reject_delivery() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'forced rollback'; END $$`,
    );
    await client.query(
      'CREATE TRIGGER reject_delivery BEFORE UPDATE ON operator_deliveries FOR EACH ROW EXECUTE FUNCTION reject_delivery()',
    );
    const request = SyncRequestSchema.parse({
      deviceId: randomUUID(),
      commands: [
        {
          commandId: randomUUID(),
          commandType: 'hear_notice',
          occurredAt: capturedAt,
          payload: { id: notice.id },
        },
      ],
    });
    await expect(repository.sync(farmId, request)).rejects.toThrow('forced rollback');
    expect((await client.query('SELECT * FROM farm_work_states')).rows).toEqual(before);
    expect((await client.query('SELECT * FROM farm_changes ORDER BY cursor')).rows).toEqual(feed);
    expect(
      (await client.query('SELECT count(*)::int AS count FROM device_events')).rows[0].count,
    ).toBe(0);
    await client.query('DROP TRIGGER reject_delivery ON operator_deliveries');
    expect((await repository.sync(farmId, request)).processedCommandIds).toHaveLength(1);
  });
  it('rejects one concurrent write from independent repositories', async () => {
    await runMigrations(client);
    await seed();
    const left = work();
    const right = work();
    let arrivals = 0;
    let release!: () => void;
    const ready = new Promise<void>((resolve) => {
      release = resolve;
    });
    for (const repository of [left, right])
      afterSnapshot(repository, async () => {
        if (++arrivals === 2) release();
        await ready;
      });
    const writes = await Promise.allSettled([
      left.addSource(farmId, { title: 'First', url: null, notes: 'First' }),
      right.addSource(farmId, { title: 'Second', url: null, notes: 'Second' }),
    ]);
    expect(writes.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(writes.find((result) => result.status === 'rejected')).toMatchObject({
      reason: expect.any(VersionConflictError),
    });
    const read = await work().get(farmId);
    expect(read.sources).toHaveLength(1);
    expect(
      (await client.query('SELECT state FROM farm_work_states')).rows[0].state.sources,
    ).toEqual(read.sources);
  });

  it('refuses an empty ledger over existing tables', async () => {
    await client.query(
      'CREATE TABLE schema_migrations(version text PRIMARY KEY); CREATE TABLE existing_data(value text)',
    );
    await expect(runMigrations(client)).rejects.toThrow('empty migration ledger');
    expect(
      (await client.query('SELECT count(*)::int AS count FROM schema_migrations')).rows[0].count,
    ).toBe(0);
  });
  it('replays rejected command IDs from the PostgreSQL ledger without another result or feed row', async () => {
    await runMigrations(client);
    await seed();
    const commandId = randomUUID();
    const request = SyncRequestSchema.parse({
      deviceId: randomUUID(),
      commands: [
        {
          commandId,
          commandType: 'acknowledge_task',
          occurredAt: capturedAt,
          payload: { id: randomUUID() },
        },
      ],
    });
    const first = await work().sync(farmId, request);
    const retry = await work().sync(farmId, request);
    expect(first.rejectedOperations).toHaveLength(1);
    expect(retry.rejectedOperations).toEqual(first.rejectedOperations);
    expect(
      (await client.query('SELECT count(*)::int AS count FROM device_events')).rows[0].count,
    ).toBe(1);
    expect(
      (await client.query('SELECT count(*)::int AS count FROM farm_changes')).rows[0].count,
    ).toBe(0);
  });
  it('replays accepted commands without repeating their delivery change', async () => {
    await runMigrations(client);
    await seed();
    const notice = await work().addPlannerNotice(farmId, {
      title: 'Update',
      context: '',
      audioUri: 'media://human-voice',
      recordingId: randomUUID(),
    });
    const request = SyncRequestSchema.parse({
      deviceId: randomUUID(),
      commands: [
        {
          commandId: randomUUID(),
          commandType: 'hear_notice',
          occurredAt: capturedAt,
          payload: { id: notice.id },
        },
      ],
    });
    const first = await work().sync(farmId, request);
    const feed = (await client.query('SELECT * FROM farm_changes ORDER BY cursor')).rows;
    const retry = await work().sync(farmId, request);
    expect(first.processedCommandIds).toHaveLength(1);
    expect(retry.processedCommandIds).toEqual(first.processedCommandIds);
    expect((await client.query('SELECT * FROM farm_changes ORDER BY cursor')).rows).toEqual(feed);
    expect(
      (await client.query('SELECT count(*)::int AS count FROM device_events')).rows[0].count,
    ).toBe(1);
  });
  it('does not rewrite unchanged plans, tasks, provenance or snapshots on reference writes', async () => {
    await runMigrations(client);
    await seed();
    const repository = work();
    const plan = await repository.addPlan(farmId, {
      title: 'Plan',
      goalStatement: 'Check the crop',
      season: 'Current',
      actions: ['Inspect'],
      riskNote: null,
      source: 'manual',
      provenance: ['human:planner'],
    });
    const task = (await repository.addPlannerTask(farmId, {
      planId: plan.id,
      planTitle: plan.title,
      title: 'Inspect',
      subject: 'Crop',
      instrumentKind: null,
      dueDate: null,
      placeId,
      placeLabel: 'Field',
      instructionAudioUri: 'media://human',
      instructionRecordingId: randomUUID(),
      reportPromptAudioUri: 'media://prompt',
      reportPromptRecordingId: randomUUID(),
      minimumPhotos: 1,
      markerRequired: false,
      performerRequired: true,
      origin: 'manual',
      suggestionId: null,
      provenance: ['human:planner'],
    }))!;
    const tables = ['plans', 'tasks', 'provenance_links', 'assignment_snapshots'];
    const readProjections = async () => {
      const rows: pg.QueryResultRow[][] = [];
      for (const table of tables) rows.push((await client.query(`SELECT * FROM ${table}`)).rows);
      return rows;
    };
    const before = await readProjections();
    await client.query('CREATE TABLE projection_writes(table_name text)');
    await client.query(
      `CREATE FUNCTION record_projection_write() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN INSERT INTO projection_writes VALUES(TG_TABLE_NAME); RETURN NEW; END $$`,
    );
    for (const table of tables)
      await client.query(
        `CREATE TRIGGER record_write BEFORE UPDATE ON ${table} FOR EACH ROW EXECUTE FUNCTION record_projection_write()`,
      );
    await repository.addSource(farmId, { title: source.title, url: null, notes: source.notes });
    await repository.addMarker(farmId, {
      placeId,
      label: marker.label,
      recipe: marker.recipe,
      expectedDurability: marker.expectedDurability,
    });
    await repository.addWeatherSnapshot(farmId, forecast);
    expect(await readProjections()).toEqual(before);
    expect(
      (await client.query('SELECT count(*)::int AS count FROM projection_writes')).rows[0].count,
    ).toBe(0);
    await repository.addPlanAction(farmId, plan.id, 'Check again');
    expect((await client.query('SELECT version FROM plans')).rows[0].version).toBe(
      before[0]![0]!.version + 1,
    );
    expect((await client.query('SELECT * FROM tasks')).rows).toEqual(before[1]);
    await repository.sync(
      farmId,
      SyncRequestSchema.parse({ acknowledgedPlannerTaskIds: [task.id] }),
    );
    expect((await client.query('SELECT version,status FROM tasks')).rows[0]).toEqual({
      version: before[1]![0]!.version + 1,
      status: 'in_field',
    });
    expect((await client.query('SELECT * FROM assignment_snapshots')).rows).toEqual(before[3]);
  });
  it('reports a real stale-write conflict using only one pooled connection', async () => {
    await runMigrations(client);
    await seed();
    const stale = work({ max: 1, connectionTimeoutMillis: 500 });
    const writer = work();
    const ownedPool = pool(stale);
    const originalQuery = ownedPool.query.bind(ownedPool);
    vi.spyOn(ownedPool, 'query').mockImplementation((async (
      statement: string,
      values?: unknown[],
    ) => {
      const result = await originalQuery(statement, values);
      if (statement.startsWith('SELECT payload FROM device_events'))
        await writer.addSource(farmId, { title: source.title, url: null, notes: source.notes });
      return result;
    }) as typeof ownedPool.query);
    const request = SyncRequestSchema.parse({
      deviceId: randomUUID(),
      commands: [
        {
          commandId: randomUUID(),
          commandType: 'acknowledge_task',
          occurredAt: capturedAt,
          payload: { id: randomUUID() },
        },
      ],
    });
    await expect(stale.sync(farmId, request)).rejects.toBeInstanceOf(VersionConflictError);
    expect(
      (await client.query('SELECT count(*)::int AS count FROM device_events')).rows[0].count,
    ).toBe(0);
    expect((await stale.get(farmId)).sources).toHaveLength(1);
  });
  it('does not reject a current sync when an older read completes during ledger lookup', async () => {
    await runMigrations(client);
    await seed();
    const repository = work();
    const writer = work();
    const ownedPool = pool(repository);
    const gate = () => {
      let resolve!: () => void;
      const promise = new Promise<void>((done) => {
        resolve = done;
      });
      return { promise, resolve };
    };
    const oldSnapshot = gate();
    const releaseOld = gate();
    const ledger = gate();
    const releaseLedger = gate();
    let paused = false;
    afterSnapshot(repository, async () => {
      if (!paused) {
        paused = true;
        oldSnapshot.resolve();
        await releaseOld.promise;
      }
    });
    const originalQuery = ownedPool.query.bind(ownedPool);
    vi.spyOn(ownedPool, 'query').mockImplementation((async (
      statement: string,
      values?: unknown[],
    ) => {
      const result = await originalQuery(statement, values);
      if (statement.startsWith('SELECT payload FROM device_events')) {
        ledger.resolve();
        await releaseLedger.promise;
      }
      return result;
    }) as typeof ownedPool.query);
    const oldRead = repository.get(farmId);
    let syncing: ReturnType<WorkRepository['sync']> | undefined;
    try {
      await oldSnapshot.promise;
      await writer.addSource(farmId, { title: source.title, url: null, notes: source.notes });
      const request = SyncRequestSchema.parse({
        deviceId: randomUUID(),
        commands: [
          {
            commandId: randomUUID(),
            commandType: 'acknowledge_task',
            occurredAt: capturedAt,
            payload: { id: randomUUID() },
          },
        ],
      });
      syncing = repository.sync(farmId, request);
      await ledger.promise;
      releaseOld.resolve();
      expect((await oldRead).sources).toEqual([]);
      releaseLedger.resolve();
      expect((await syncing).rejectedOperations).toHaveLength(1);
      expect((await repository.get(farmId)).sources).toHaveLength(1);
    } finally {
      releaseOld.resolve();
      releaseLedger.resolve();
      await Promise.allSettled([oldRead, ...(syncing ? [syncing] : [])]);
    }
  });
  it('persists the reviewed weather link in both relational and compatibility stores', async () => {
    await runMigrations(client);
    await seed();
    const repository = work();
    const snapshot = await repository.addWeatherSnapshot(farmId, forecastFixture());
    const observation = await saveWeatherObservation(repository, farmId, placeId);
    const completed = await repository.completeReviewedSubmission(
      farmId,
      observation.id,
      {
        confirmedText: 'It rained.',
        confirmedBy: 'Planner',
      },
      weatherFarmFixture(farmId, placeId),
    );
    expect(completed.submission.weatherSnapshotId).toBe(snapshot.id);
    expect((await work().reportById(farmId, observation.id))?.weatherSnapshotId).toBe(snapshot.id);
    const aggregate = (
      await client.query('SELECT state FROM farm_work_states WHERE farm_id=$1', [farmId])
    ).rows[0].state;
    expect(
      aggregate.submissions.find((item: { id: string }) => item.id === observation.id)
        .weatherSnapshotId,
    ).toBe(snapshot.id);
    expect(
      (
        await client.query('SELECT weather_snapshot_id FROM submissions WHERE id=$1', [
          observation.id,
        ])
      ).rows[0].weather_snapshot_id,
    ).toBe(snapshot.id);
  });

  it('backfills an established link without changing the aggregate or reselecting weather', async () => {
    await runMigrations(client, 7);
    await seed();
    const repository = work();
    const snapshot = await repository.addWeatherSnapshot(farmId, forecastFixture());
    const observation = await saveWeatherObservation(repository, farmId, placeId);
    await repository.completeReviewedSubmission(
      farmId,
      observation.id,
      { confirmedText: 'It rained.', confirmedBy: 'Planner' },
      weatherFarmFixture(farmId, placeId),
    );
    // Simulate the previous writer: the aggregate had the link but the relational column did not.
    await client.query('UPDATE submissions SET weather_snapshot_id=NULL WHERE id=$1', [
      observation.id,
    ]);
    const before = (await client.query('SELECT * FROM farm_work_states')).rows;
    await runMigrations(client);
    expect(
      (
        await client.query('SELECT weather_snapshot_id FROM submissions WHERE id=$1', [
          observation.id,
        ])
      ).rows[0].weather_snapshot_id,
    ).toBe(snapshot.id);
    expect((await client.query('SELECT * FROM farm_work_states')).rows).toEqual(before);
    await runMigrations(client);
    expect(
      (await client.query('SELECT count(*)::int AS count FROM schema_migrations')).rows[0].count,
    ).toBe(8);
  });
  it('refuses contradictory relational weather provenance without overwriting it', async () => {
    await runMigrations(client, 7);
    await seed();
    const repository = work();
    const first = await repository.addWeatherSnapshot(farmId, forecastFixture());
    const other = await repository.addWeatherSnapshot(
      farmId,
      forecastFixture('2026-10-22', '2026-10-22T05:00:00.000Z'),
    );
    const observation = await saveWeatherObservation(repository, farmId, placeId);
    await repository.completeReviewedSubmission(
      farmId,
      observation.id,
      { confirmedText: 'It rained.', confirmedBy: 'Planner' },
      weatherFarmFixture(farmId, placeId),
    );
    expect(first.id).not.toBe(other.id);
    await client.query('UPDATE submissions SET weather_snapshot_id=$2 WHERE id=$1', [
      observation.id,
      other.id,
    ]);
    await expect(runMigrations(client)).rejects.toThrow('disagrees');
    expect(
      (
        await client.query('SELECT weather_snapshot_id FROM submissions WHERE id=$1', [
          observation.id,
        ])
      ).rows[0].weather_snapshot_id,
    ).toBe(other.id);
    expect(
      (
        await client.query(
          "SELECT count(*)::int AS count FROM schema_migrations WHERE version='008_observation_weather_links'",
        )
      ).rows[0].count,
    ).toBe(0);
  });
  it('rolls back a review and its link atomically when relational weather persistence fails', async () => {
    await runMigrations(client);
    await seed();
    const repository = work({ max: 1, connectionTimeoutMillis: 500 });
    await repository.addWeatherSnapshot(farmId, forecastFixture());
    const observation = await saveWeatherObservation(repository, farmId, placeId);
    const before = (await client.query('SELECT * FROM farm_work_states')).rows;
    await client.query(
      `CREATE FUNCTION reject_weather_link() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.weather_snapshot_id IS NOT NULL THEN RAISE EXCEPTION 'weather write failed'; END IF; RETURN NEW; END $$`,
    );
    await client.query(
      'CREATE TRIGGER reject_weather BEFORE UPDATE ON submissions FOR EACH ROW EXECUTE FUNCTION reject_weather_link()',
    );
    await expect(
      repository.completeReviewedSubmission(
        farmId,
        observation.id,
        { confirmedText: 'It rained.', confirmedBy: 'Planner' },
        weatherFarmFixture(farmId, placeId),
      ),
    ).rejects.toThrow('weather write failed');
    expect((await client.query('SELECT * FROM farm_work_states')).rows).toEqual(before);
    expect(
      (
        await client.query('SELECT weather_snapshot_id FROM submissions WHERE id=$1', [
          observation.id,
        ])
      ).rows[0].weather_snapshot_id,
    ).toBeNull();
    expect((await client.query('SELECT count(*)::int AS count FROM reviews')).rows[0].count).toBe(
      0,
    );
  });

  it('rejects cross-farm historical weather links during backfill', async () => {
    await runMigrations(client, 7);
    await seed();
    const repository = work();
    const snapshot = await repository.addWeatherSnapshot(farmId, forecastFixture());
    const observation = await saveWeatherObservation(repository, farmId, placeId);
    const otherFarm = randomUUID();
    await client.query(
      "INSERT INTO farms(id,name,country_code,locality,profile,version,created_at,updated_at) VALUES($1,'Other','MW','Other','{}',1,now(),now())",
      [otherFarm],
    );
    await client.query('UPDATE weather_snapshots SET farm_id=$2 WHERE id=$1', [
      snapshot.id,
      otherFarm,
    ]);
    await client.query(
      "UPDATE farm_work_states SET state=jsonb_set(state,'{submissions,0,weatherSnapshotId}',to_jsonb($2::text)) WHERE farm_id=$1",
      [farmId, snapshot.id],
    );
    await expect(runMigrations(client)).rejects.toThrow('cross-farm');
    expect(
      (
        await client.query('SELECT weather_snapshot_id FROM submissions WHERE id=$1', [
          observation.id,
        ])
      ).rows[0].weather_snapshot_id,
    ).toBeNull();
  });
  it('reads references and aggregate from one snapshot while another writer commits', async () => {
    await runMigrations(client);
    await seed();
    const reader = work();
    const writer = work();
    afterSnapshot(reader, async () => {
      await writer.addSource(farmId, { title: source.title, url: null, notes: source.notes });
    });
    expect((await reader.get(farmId)).sources).toEqual([]);
    expect((await writer.get(farmId)).sources).toHaveLength(1);
  });
});
