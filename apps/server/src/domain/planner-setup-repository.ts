import type { PlannerSetupInput, PlannerSetupRecord } from '@munda/contracts';
import { PlannerSetupRecordSchema } from '@munda/contracts';
import pg from 'pg';
import { FarmNotFoundError, VersionConflictError } from './farm-repository.js';

function now() {
  return new Date().toISOString();
}

export interface PlannerSetupRepository {
  get(farmId: string): Promise<PlannerSetupRecord>;
  create(farmId: string, setup: PlannerSetupInput): Promise<PlannerSetupRecord>;
  replace(
    farmId: string,
    setup: PlannerSetupInput,
    expectedVersion: number,
  ): Promise<PlannerSetupRecord>;
}

/** Development adapter. Its data intentionally lasts only for the server process. */
export class MemoryPlannerSetupRepository implements PlannerSetupRepository {
  private readonly records = new Map<string, PlannerSetupRecord>();

  async get(farmId: string) {
    const record = this.records.get(farmId);
    if (record) return structuredClone(record);
    throw new FarmNotFoundError(`Planner setup for farm ${farmId} was not found.`);
  }

  async create(farmId: string, setup: PlannerSetupInput) {
    if (this.records.has(farmId)) throw new VersionConflictError(this.records.get(farmId)!.version);
    const timestamp = now();
    const record: PlannerSetupRecord = {
      ...setup,
      farmId,
      version: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    this.records.set(farmId, record);
    return structuredClone(record);
  }

  async replace(farmId: string, setup: PlannerSetupInput, expectedVersion: number) {
    const existing = await this.get(farmId);
    if (existing.version !== expectedVersion) throw new VersionConflictError(existing.version);
    const record: PlannerSetupRecord = {
      ...setup,
      farmId,
      version: existing.version + 1,
      createdAt: existing.createdAt,
      updatedAt: now(),
    };
    this.records.set(farmId, record);
    return structuredClone(record);
  }
}

/** Production adapter. PostgreSQL is consulted for every read and versioned write. */
export class PostgresPlannerSetupRepository implements PlannerSetupRepository {
  private readonly pool: pg.Pool;

  constructor(connectionString: string) {
    this.pool = new pg.Pool({ connectionString });
  }

  async get(farmId: string) {
    const result = await this.pool.query<{ setup: PlannerSetupRecord }>(
      'SELECT setup FROM planner_setup_states WHERE farm_id = $1',
      [farmId],
    );
    const record = result.rows[0]?.setup;
    if (!record) throw new FarmNotFoundError(`Planner setup for farm ${farmId} was not found.`);
    return PlannerSetupRecordSchema.parse(record);
  }

  async create(farmId: string, setup: PlannerSetupInput) {
    const timestamp = now();
    const record: PlannerSetupRecord = {
      ...setup,
      farmId,
      version: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    const result = await this.pool.query<{ setup: PlannerSetupRecord }>(
      `INSERT INTO planner_setup_states(farm_id,setup,version,created_at,updated_at)
       VALUES($1,$2,1,$3,$3)
       ON CONFLICT(farm_id) DO NOTHING
       RETURNING setup`,
      [farmId, JSON.stringify(record), timestamp],
    );
    if (!result.rows[0]) throw new VersionConflictError((await this.get(farmId)).version);
    return result.rows[0].setup;
  }

  async replace(farmId: string, setup: PlannerSetupInput, expectedVersion: number) {
    const existing = await this.get(farmId);
    const timestamp = now();
    const record: PlannerSetupRecord = {
      ...setup,
      farmId,
      version: expectedVersion + 1,
      createdAt: existing.createdAt,
      updatedAt: timestamp,
    };
    const result = await this.pool.query<{ setup: PlannerSetupRecord }>(
      `UPDATE planner_setup_states
       SET setup=$2,version=$3,updated_at=$4
       WHERE farm_id=$1 AND version=$5
       RETURNING setup`,
      [farmId, JSON.stringify(record), record.version, timestamp, expectedVersion],
    );
    if (result.rows[0]) return result.rows[0].setup;
    throw new VersionConflictError((await this.get(farmId)).version);
  }
}
