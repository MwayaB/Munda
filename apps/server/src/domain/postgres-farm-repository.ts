import pg from 'pg';
import type {
  AddCropInput,
  AddLivestockInput,
  AddPlaceInput,
  CorrectionInput,
  CreateFarmInput,
  FarmProfile,
  PlannerSetupInput,
} from '@munda/contracts';
import { FarmProfileSchema } from '@munda/contracts';
import {
  MemoryFarmRepository,
  VersionConflictError,
  type AuditEvent,
  type CorrectionRecord,
} from './farm-repository.js';

export class PostgresFarmRepository extends MemoryFarmRepository {
  private pool: pg.Pool;
  private loaded = false;
  constructor(connectionString: string) {
    super();
    this.pool = new pg.Pool({ connectionString });
  }
  private async ensure() {
    if (this.loaded) return;
    const [farms, audit, corrections] = await Promise.all([
      this.pool.query<{ profile: FarmProfile }>('SELECT profile FROM farms'),
      this.pool.query<AuditEvent>(
        'SELECT id,farm_id AS "farmId",actor_id AS "actorId",event_type AS "eventType",entity_type AS "entityType",entity_id AS "entityId",occurred_at AS "occurredAt",metadata FROM audit_events ORDER BY occurred_at',
      ),
      this.pool.query<CorrectionRecord>(
        'SELECT id,farm_id AS "farmId",entity_type AS "entityType",entity_id AS "entityId",field,previous_value AS "previousValue",new_value AS "newValue",reason_code AS "reasonCode",reason_note AS "reasonNote",applied_by AS "appliedBy",applied_at AS "appliedAt" FROM farm_corrections ORDER BY applied_at',
      ),
    ]);
    for (const row of farms.rows) {
      const profile = FarmProfileSchema.parse(row.profile);
      this.farms.set(profile.id, profile);
    }
    this.auditEvents = audit.rows.map((x) => ({
      ...x,
      occurredAt: new Date(x.occurredAt).toISOString(),
    }));
    this.correctionRecords = corrections.rows.map((x) => ({
      ...x,
      appliedAt: new Date(x.appliedAt).toISOString(),
    }));
    this.loaded = true;
  }
  private async refreshFarm(farmId: string) {
    const result = await this.pool.query<{ profile: FarmProfile }>(
      'SELECT profile FROM farms WHERE id=$1',
      [farmId],
    );
    const value = result.rows[0]?.profile;
    if (value) this.farms.set(farmId, FarmProfileSchema.parse(value));
  }
  private async persist(profile: FarmProfile, writeProfile = true) {
    if (writeProfile)
      await this.pool.query(
        `INSERT INTO farms(id,name,country_code,locality,profile,version,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,now()) ON CONFLICT(id) DO UPDATE SET name=EXCLUDED.name,country_code=EXCLUDED.country_code,locality=EXCLUDED.locality,profile=EXCLUDED.profile,version=EXCLUDED.version,updated_at=now()`,
        [
          profile.id,
          profile.name,
          profile.countryCode,
          profile.locality,
          JSON.stringify(profile),
          profile.version,
          profile.createdAt,
        ],
      );
    for (const event of this.auditEvents.filter((x) => x.farmId === profile.id))
      await this.pool.query(
        `INSERT INTO audit_events(id,farm_id,actor_id,event_type,entity_type,entity_id,occurred_at,metadata) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(id) DO NOTHING`,
        [
          event.id,
          event.farmId,
          event.actorId,
          event.eventType,
          event.entityType,
          event.entityId,
          event.occurredAt,
          JSON.stringify(event.metadata),
        ],
      );
    for (const record of this.correctionRecords.filter((x) => x.farmId === profile.id))
      await this.pool.query(
        `INSERT INTO farm_corrections(id,farm_id,entity_type,entity_id,field,previous_value,new_value,reason_code,reason_note,applied_by,applied_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT(id) DO NOTHING`,
        [
          record.id,
          record.farmId,
          record.entityType,
          record.entityId,
          record.field,
          JSON.stringify(record.previousValue),
          JSON.stringify(record.newValue),
          record.reasonCode,
          record.reasonNote,
          record.appliedBy,
          record.appliedAt,
        ],
      );
  }
  private async persistVersioned(profile: FarmProfile, expectedVersion: number) {
    const result = await this.pool.query(
      `UPDATE farms SET name=$2,country_code=$3,locality=$4,profile=$5,version=$6,updated_at=now()
       WHERE id=$1 AND version=$7 RETURNING version`,
      [
        profile.id,
        profile.name,
        profile.countryCode,
        profile.locality,
        JSON.stringify(profile),
        profile.version,
        expectedVersion,
      ],
    );
    if (!result.rowCount) {
      const current = await this.pool.query<{ profile: FarmProfile; version: number }>(
        'SELECT profile,version FROM farms WHERE id=$1',
        [profile.id],
      );
      if (current.rows[0]) this.farms.set(profile.id, current.rows[0].profile);
      throw new VersionConflictError(current.rows[0]?.version ?? expectedVersion);
    }
    await this.persist(profile, false);
  }
  override async list() {
    await this.ensure();
    return super.list();
  }
  override async get(id: string) {
    await this.ensure();
    await this.refreshFarm(id);
    return super.get(id);
  }
  override async create(input: CreateFarmInput) {
    await this.ensure();
    const value = await super.create(input);
    await this.persist(value);
    return value;
  }
  override async addPlace(farmId: string, input: AddPlaceInput, actorId: string) {
    await this.ensure();
    await this.refreshFarm(farmId);
    const value = await super.addPlace(farmId, input, actorId);
    await this.persistVersioned(value, input.expectedVersion);
    return value;
  }
  override async addCrop(farmId: string, input: AddCropInput, actorId: string) {
    await this.ensure();
    await this.refreshFarm(farmId);
    const value = await super.addCrop(farmId, input, actorId);
    await this.persistVersioned(value, input.expectedVersion);
    return value;
  }
  override async addLivestock(farmId: string, input: AddLivestockInput, actorId: string) {
    await this.ensure();
    await this.refreshFarm(farmId);
    const value = await super.addLivestock(farmId, input, actorId);
    await this.persistVersioned(value, input.expectedVersion);
    return value;
  }
  override async reconcileSetup(farmId: string, setup: PlannerSetupInput, actorId: string) {
    await this.ensure();
    await this.refreshFarm(farmId);
    const value = await super.reconcileSetup(farmId, setup, actorId);
    await this.persistVersioned(value, value.version - 1);
    return value;
  }
  override async correct(farmId: string, input: CorrectionInput, actorId: string) {
    await this.ensure();
    await this.refreshFarm(farmId);
    const value = await super.correct(farmId, input, actorId);
    await this.persistVersioned(value, input.expectedVersion);
    return value;
  }
  override async audit(farmId: string) {
    await this.ensure();
    return super.audit(farmId);
  }
  override async corrections(farmId: string) {
    await this.ensure();
    return super.corrections(farmId);
  }
}
