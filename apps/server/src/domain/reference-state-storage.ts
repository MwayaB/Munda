import type pg from 'pg';
import {
  MarkerSchema,
  SourceSchema,
  WeatherSnapshotSchema,
  type WorkState,
} from '@munda/contracts';

type ReferenceState = Pick<WorkState, 'sources' | 'markers' | 'weatherSnapshots'>;
const iso = (value: Date | string | null) =>
  value === null ? null : new Date(value).toISOString();

/** Relational authority for references; compatibility JSON is never read for these collections. */
export async function hydrateReferenceState(
  client: Pick<pg.PoolClient, 'query'>,
  farmId: string,
): Promise<ReferenceState> {
  const [sources, markers, weather] = [
    await client.query(
      'SELECT id,farm_id AS "farmId",title,url,notes,captured_at AS "capturedAt" FROM sources WHERE farm_id=$1 ORDER BY storage_position,id',
      [farmId],
    ),
    await client.query(
      'SELECT id,farm_id AS "farmId",place_id AS "placeId",local_label AS label,fabrication_recipe AS recipe,expected_durability AS "expectedDurability",status,installed_at AS "installedAt",created_at AS "createdAt" FROM markers WHERE farm_id=$1 ORDER BY storage_position,id',
      [farmId],
    ),
    await client.query(
      'SELECT id,farm_id AS "farmId",provider,model,issue_time AS "issueTime",valid_from::text AS "validFrom",valid_to::text AS "validTo",retrieved_at AS "retrievedAt",forecast FROM weather_snapshots WHERE farm_id=$1 ORDER BY storage_position,id',
      [farmId],
    ),
  ];
  return {
    sources: sources.rows.map((row) =>
      SourceSchema.parse({ ...row, capturedAt: iso(row.capturedAt) }),
    ),
    markers: markers.rows.map((row) =>
      MarkerSchema.parse({
        ...row,
        installedAt: iso(row.installedAt),
        createdAt: iso(row.createdAt),
      }),
    ),
    weatherSnapshots: weather.rows.map((row) =>
      WeatherSnapshotSchema.parse({
        ...row,
        issueTime: iso(row.issueTime),
        retrievedAt: iso(row.retrievedAt),
      }),
    ),
  };
}

/** Write only changed references in the caller's state/feed/command transaction. */
export async function persistReferenceState(
  client: Pick<pg.PoolClient, 'query'>,
  farmId: string,
  next: ReferenceState,
  previous: ReferenceState,
) {
  const changed = <T extends { id: string }>(after: T[], before: T[]) => {
    const existing = new Map(before.map((item) => [item.id, JSON.stringify(item)]));
    return after.filter((item) => existing.get(item.id) !== JSON.stringify(item));
  };
  for (const source of changed(next.sources, previous.sources)) {
    SourceSchema.parse(source);
    await client.query(
      `INSERT INTO sources(id,farm_id,title,url,notes,captured_at,storage_position) VALUES($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT(id) DO UPDATE SET title=EXCLUDED.title,url=EXCLUDED.url,notes=EXCLUDED.notes`,
      [
        source.id,
        farmId,
        source.title,
        source.url,
        source.notes,
        source.capturedAt,
        next.sources.findIndex((item) => item.id === source.id),
      ],
    );
  }
  for (const marker of changed(next.markers, previous.markers)) {
    MarkerSchema.parse(marker);
    await client.query(
      `INSERT INTO markers(id,farm_id,place_id,local_label,fabrication_recipe,expected_durability,status,installed_at,created_at,storage_position)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(id) DO UPDATE SET place_id=EXCLUDED.place_id,
      local_label=EXCLUDED.local_label,fabrication_recipe=EXCLUDED.fabrication_recipe,expected_durability=EXCLUDED.expected_durability,
      status=EXCLUDED.status,installed_at=EXCLUDED.installed_at,version=markers.version+1`,
      [
        marker.id,
        farmId,
        marker.placeId,
        marker.label,
        marker.recipe,
        marker.expectedDurability,
        marker.status,
        marker.installedAt,
        marker.createdAt,
        next.markers.findIndex((item) => item.id === marker.id),
      ],
    );
  }
  for (const snapshot of changed(next.weatherSnapshots, previous.weatherSnapshots)) {
    WeatherSnapshotSchema.parse(snapshot);
    await client.query(
      `INSERT INTO weather_snapshots(id,farm_id,provider,model,issue_time,valid_from,valid_to,retrieved_at,forecast,storage_position)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        snapshot.id,
        farmId,
        snapshot.provider,
        snapshot.model,
        snapshot.issueTime,
        snapshot.validFrom,
        snapshot.validTo,
        snapshot.retrievedAt,
        JSON.stringify(snapshot.forecast),
        next.weatherSnapshots.findIndex((item) => item.id === snapshot.id),
      ],
    );
  }
}
