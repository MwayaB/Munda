import { randomUUID } from 'node:crypto';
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

type FarmRow = {
  id: string;
  name: string;
  countryCode: string;
  locality: string;
  description: string | null;
  plannerLanguage: string | null;
  operatorLanguage: string | null;
  version: number;
  createdAt: Date | string;
};

const iso = (value: Date | string | null) => (value ? new Date(value).toISOString() : null);

function profileReadiness(profile: Omit<FarmProfile, 'readiness'>): FarmProfile['readiness'] {
  const hasPlace = profile.places.some((place) => !place.validTo);
  const hasProduction =
    profile.crops.some((crop) => !crop.validTo) ||
    profile.livestock.some((group) => !group.validTo);
  const limitations: string[] = [];
  if (!hasPlace) limitations.push('Add at least one locally meaningful place.');
  if (!hasProduction) limitations.push('Add at least one crop or livestock group.');
  limitations.push('Farm instrumentation has not started.');
  limitations.push('Observation provenance has not been established.');
  return {
    goalsReady: Boolean(
      profile.name &&
      profile.locality &&
      profile.plannerLabel &&
      profile.operatorLabel &&
      hasPlace &&
      hasProduction,
    ),
    operatorReady: false,
    observationReady: false,
    syncReady: false,
    limitations,
  };
}

/** PostgreSQL implementation whose profile source of truth is relational, not farms.profile JSON. */
export class NormalizedPostgresFarmRepository extends MemoryFarmRepository {
  private readonly pool: pg.Pool;
  private loaded = false;

  constructor(connectionString: string) {
    super();
    this.pool = new pg.Pool({ connectionString });
  }

  private async ensure() {
    if (this.loaded) return;
    const farms = await this.pool.query<FarmRow>(
      `SELECT id,name,country_code AS "countryCode",locality,description,
              planner_language AS "plannerLanguage",operator_language AS "operatorLanguage",
              version,created_at AS "createdAt"
         FROM farms`,
    );
    for (const farm of farms.rows) this.farms.set(farm.id, await this.hydrate(farm));
    const [audit, corrections] = await Promise.all([
      this.pool.query<AuditEvent>(
        `SELECT id,farm_id AS "farmId",actor_id AS "actorId",event_type AS "eventType",
                entity_type AS "entityType",entity_id AS "entityId",occurred_at AS "occurredAt",metadata
           FROM audit_events ORDER BY occurred_at`,
      ),
      this.pool.query<CorrectionRecord>(
        `SELECT id,farm_id AS "farmId",entity_type AS "entityType",entity_id AS "entityId",field,
                previous_value AS "previousValue",new_value AS "newValue",reason_code AS "reasonCode",
                reason_note AS "reasonNote",applied_by AS "appliedBy",applied_at AS "appliedAt"
           FROM farm_corrections ORDER BY applied_at`,
      ),
    ]);
    this.auditEvents = audit.rows.map((event) => ({
      ...event,
      occurredAt: iso(event.occurredAt)!,
    }));
    this.correctionRecords = corrections.rows.map((record) => ({
      ...record,
      appliedAt: iso(record.appliedAt)!,
    }));
    this.loaded = true;
  }

  private async hydrate(row: FarmRow): Promise<FarmProfile> {
    const [people, places, identifiers, crops, livestock] = await Promise.all([
      this.pool.query<{ role: 'planner' | 'operator'; label: string; language: string }>(
        'SELECT role,label,language FROM farm_people WHERE farm_id=$1',
        [row.id],
      ),
      this.pool.query<{
        id: string;
        parentPlaceId: string | null;
        placeType: string;
        locationDescription: string | null;
        latitude: number | null;
        longitude: number | null;
        validFrom: Date | string;
        validTo: Date | string | null;
      }>(
        `SELECT id,parent_place_id AS "parentPlaceId",place_type AS "placeType",
                 location_description AS "locationDescription",latitude,longitude,valid_from AS "validFrom",valid_to AS "validTo"
            FROM farm_places WHERE farm_id=$1`,
        [row.id],
      ),
      this.pool.query<{
        id: string;
        placeId: string;
        type: 'local_name' | 'short_code' | 'spoken_descriptor' | 'legacy_name';
        value: string;
        language: string | null;
        isPrimary: boolean;
        validFrom: Date | string;
        validTo: Date | string | null;
      }>(
        `SELECT id,place_id AS "placeId",identifier_type AS type,value,language,is_primary AS "isPrimary",
                 valid_from AS "validFrom",valid_to AS "validTo" FROM place_identifiers WHERE farm_id=$1`,
        [row.id],
      ),
      this.pool.query<{
        id: string;
        placeId: string;
        cropName: string;
        normalizedName: string | null;
        varietyValue: string | null;
        varietyState: 'confirmed' | 'approximate' | 'unknown';
        stageValue: string | null;
        plantingDate: string | null;
        plantingDateState: 'confirmed' | 'approximate' | 'unknown';
        validFrom: Date | string;
        validTo: Date | string | null;
      }>(
        `SELECT p.id,p.place_id AS "placeId",p.recorded_name AS "cropName",c.canonical_name AS "normalizedName",
                 p.variety_value AS "varietyValue",p.variety_state AS "varietyState",p.stage_value AS "stageValue",
                 p.planting_date::text AS "plantingDate",p.planting_date_state AS "plantingDateState",
                 p.valid_from AS "validFrom",p.valid_to AS "validTo"
            FROM farm_crop_presences p JOIN crop_catalog c ON c.id=p.crop_id WHERE p.farm_id=$1`,
        [row.id],
      ),
      this.pool.query<{
        id: string;
        placeId: string;
        livestockType: string;
        identifier: string | null;
        count: number | null;
        countState: 'confirmed' | 'approximate' | 'unknown';
        validFrom: Date | string;
        validTo: Date | string | null;
      }>(
        `SELECT p.id,p.place_id AS "placeId",p.recorded_name AS "livestockType",g.local_identifier AS identifier,
                 g.count,g.count_state AS "countState",p.valid_from AS "validFrom",p.valid_to AS "validTo"
            FROM farm_livestock_presences p LEFT JOIN livestock_groups g
              ON g.livestock_presence_id=p.id AND g.valid_to IS NULL WHERE p.farm_id=$1`,
        [row.id],
      ),
    ]);
    const planner = people.rows.find((person) => person.role === 'planner');
    const operator = people.rows.find((person) => person.role === 'operator');
    const profile = {
      id: row.id,
      name: row.name,
      countryCode: row.countryCode,
      locality: row.locality,
      description: row.description,
      plannerLanguage: row.plannerLanguage ?? planner?.language ?? 'en',
      operatorLanguage: row.operatorLanguage ?? operator?.language ?? 'ny',
      plannerLabel: planner?.label ?? 'Planner',
      operatorLabel: operator?.label ?? 'Operator',
      version: row.version,
      createdAt: iso(row.createdAt)!,
      places: places.rows.map((place) => ({
        ...place,
        validFrom: iso(place.validFrom)!,
        validTo: iso(place.validTo),
        identifiers: identifiers.rows
          .filter((identifier) => identifier.placeId === place.id)
          .map((identifier) => ({
            ...identifier,
            validFrom: iso(identifier.validFrom)!,
            validTo: iso(identifier.validTo),
          })),
      })),
      crops: crops.rows.map((crop) => ({
        ...crop,
        validFrom: iso(crop.validFrom)!,
        validTo: iso(crop.validTo),
      })),
      livestock: livestock.rows.map((group) => ({
        ...group,
        validFrom: iso(group.validFrom)!,
        validTo: iso(group.validTo),
      })),
    };
    return FarmProfileSchema.parse({ ...profile, readiness: profileReadiness(profile) });
  }

  private async refresh(farmId: string) {
    const result = await this.pool.query<FarmRow>(
      `SELECT id,name,country_code AS "countryCode",locality,description,planner_language AS "plannerLanguage",
              operator_language AS "operatorLanguage",version,created_at AS "createdAt" FROM farms WHERE id=$1`,
      [farmId],
    );
    if (result.rows[0]) this.farms.set(farmId, await this.hydrate(result.rows[0]));
  }

  private async catalog(
    client: pg.PoolClient,
    table: 'crop_catalog' | 'livestock_catalog',
    name: string,
  ) {
    const existing = await client.query<{ id: string }>(
      `SELECT id FROM ${table} WHERE canonical_name=$1`,
      [name.toLowerCase()],
    );
    if (existing.rows[0]) return existing.rows[0].id;
    const id = randomUUID();
    await client.query(`INSERT INTO ${table}(id,canonical_name) VALUES($1,$2)`, [
      id,
      name.toLowerCase(),
    ]);
    return id;
  }

  private async writeProfile(profile: FarmProfile, expectedVersion: number | null) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result =
        expectedVersion === null
          ? await client.query(
              `INSERT INTO farms(id,name,country_code,locality,profile,description,planner_language,operator_language,version,created_at,updated_at)
            VALUES($1,$2,$3,$4,'{}'::jsonb,$5,$6,$7,$8,$9,now()) ON CONFLICT(id) DO NOTHING RETURNING version`,
              [
                profile.id,
                profile.name,
                profile.countryCode,
                profile.locality,
                profile.description,
                profile.plannerLanguage,
                profile.operatorLanguage,
                profile.version,
                profile.createdAt,
              ],
            )
          : await client.query(
              `UPDATE farms SET name=$2,country_code=$3,locality=$4,description=$5,planner_language=$6,operator_language=$7,version=$8,updated_at=now()
            WHERE id=$1 AND version=$9 RETURNING version`,
              [
                profile.id,
                profile.name,
                profile.countryCode,
                profile.locality,
                profile.description,
                profile.plannerLanguage,
                profile.operatorLanguage,
                profile.version,
                expectedVersion,
              ],
            );
      if (!result.rowCount) throw new VersionConflictError(expectedVersion ?? profile.version);
      for (const person of [
        { role: 'planner', label: profile.plannerLabel, language: profile.plannerLanguage },
        { role: 'operator', label: profile.operatorLabel, language: profile.operatorLanguage },
      ])
        await client.query(
          `INSERT INTO farm_people(farm_id,role,label,language) VALUES($1,$2,$3,$4)
          ON CONFLICT(farm_id,role) DO UPDATE SET label=EXCLUDED.label,language=EXCLUDED.language,version=farm_people.version+1`,
          [profile.id, person.role, person.label, person.language],
        );
      for (const place of profile.places) {
        await client.query(
          `INSERT INTO farm_places(id,farm_id,parent_place_id,place_type,location_description,latitude,longitude,version,valid_from,valid_to)
          VALUES($1,$2,$3,$4,$5,$6,$7,1,$8,$9) ON CONFLICT(id) DO UPDATE SET parent_place_id=EXCLUDED.parent_place_id,place_type=EXCLUDED.place_type,location_description=EXCLUDED.location_description,latitude=EXCLUDED.latitude,longitude=EXCLUDED.longitude,valid_to=EXCLUDED.valid_to,version=farm_places.version+1`,
          [
            place.id,
            profile.id,
            place.parentPlaceId,
            place.placeType,
            place.locationDescription,
            place.latitude,
            place.longitude,
            place.validFrom,
            place.validTo,
          ],
        );
        for (const identifier of place.identifiers)
          await client.query(
            `INSERT INTO place_identifiers(id,farm_id,place_id,identifier_type,value,language,is_primary,valid_from,valid_to)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(id) DO UPDATE SET value=EXCLUDED.value,language=EXCLUDED.language,is_primary=EXCLUDED.is_primary,valid_to=EXCLUDED.valid_to`,
            [
              identifier.id,
              profile.id,
              place.id,
              identifier.type,
              identifier.value,
              identifier.language,
              identifier.isPrimary,
              identifier.validFrom,
              identifier.validTo,
            ],
          );
      }
      for (const crop of profile.crops) {
        const cropId = await this.catalog(
          client,
          'crop_catalog',
          crop.normalizedName ?? crop.cropName,
        );
        await client.query(
          `INSERT INTO farm_crop_presences(id,farm_id,crop_id,place_id,recorded_name,variety_value,variety_state,stage_value,planting_date,planting_date_state,valid_from,valid_to)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT(id) DO UPDATE SET crop_id=EXCLUDED.crop_id,place_id=EXCLUDED.place_id,recorded_name=EXCLUDED.recorded_name,variety_value=EXCLUDED.variety_value,variety_state=EXCLUDED.variety_state,stage_value=EXCLUDED.stage_value,planting_date=EXCLUDED.planting_date,planting_date_state=EXCLUDED.planting_date_state,valid_to=EXCLUDED.valid_to,version=farm_crop_presences.version+1`,
          [
            crop.id,
            profile.id,
            cropId,
            crop.placeId,
            crop.cropName,
            crop.varietyValue,
            crop.varietyState,
            crop.stageValue,
            crop.plantingDate,
            crop.plantingDateState,
            crop.validFrom,
            crop.validTo,
          ],
        );
      }
      for (const livestock of profile.livestock) {
        const livestockId = await this.catalog(
          client,
          'livestock_catalog',
          livestock.livestockType,
        );
        await client.query(
          `INSERT INTO farm_livestock_presences(id,farm_id,livestock_id,place_id,recorded_name,valid_from,valid_to)
          VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(id) DO UPDATE SET livestock_id=EXCLUDED.livestock_id,place_id=EXCLUDED.place_id,recorded_name=EXCLUDED.recorded_name,valid_to=EXCLUDED.valid_to,version=farm_livestock_presences.version+1`,
          [
            livestock.id,
            profile.id,
            livestockId,
            livestock.placeId,
            livestock.livestockType,
            livestock.validFrom,
            livestock.validTo,
          ],
        );
        await client.query(
          `INSERT INTO livestock_groups(id,farm_id,livestock_presence_id,place_id,local_identifier,count,count_state,valid_from,valid_to)
          VALUES($1,$2,$1,$3,$4,$5,$6,$7,$8) ON CONFLICT(id) DO UPDATE SET local_identifier=EXCLUDED.local_identifier,count=EXCLUDED.count,count_state=EXCLUDED.count_state,valid_to=EXCLUDED.valid_to,version=livestock_groups.version+1`,
          [
            livestock.id,
            profile.id,
            livestock.placeId,
            livestock.identifier,
            livestock.count,
            livestock.countState,
            livestock.validFrom,
            livestock.validTo,
          ],
        );
      }
      for (const event of this.auditEvents.filter((item) => item.farmId === profile.id))
        await client.query(
          `INSERT INTO audit_events(id,farm_id,actor_id,event_type,entity_type,entity_id,occurred_at,metadata)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(id) DO NOTHING`,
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
      for (const correction of this.correctionRecords.filter((item) => item.farmId === profile.id))
        await client.query(
          `INSERT INTO farm_corrections(id,farm_id,entity_type,entity_id,field,previous_value,new_value,reason_code,reason_note,applied_by,applied_at)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT(id) DO NOTHING`,
          [
            correction.id,
            correction.farmId,
            correction.entityType,
            correction.entityId,
            correction.field,
            JSON.stringify(correction.previousValue),
            JSON.stringify(correction.newValue),
            correction.reasonCode,
            correction.reasonNote,
            correction.appliedBy,
            correction.appliedAt,
          ],
        );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  override async list() {
    await this.ensure();
    return super.list();
  }
  override async get(id: string) {
    await this.ensure();
    await this.refresh(id);
    return super.get(id);
  }
  override async create(input: CreateFarmInput) {
    await this.ensure();
    const value = await super.create(input);
    await this.writeProfile(value, null);
    return value;
  }
  override async addPlace(id: string, input: AddPlaceInput, actor: string) {
    await this.ensure();
    await this.refresh(id);
    const value = await super.addPlace(id, input, actor);
    await this.writeProfile(value, input.expectedVersion);
    return value;
  }
  override async addCrop(id: string, input: AddCropInput, actor: string) {
    await this.ensure();
    await this.refresh(id);
    const value = await super.addCrop(id, input, actor);
    await this.writeProfile(value, input.expectedVersion);
    return value;
  }
  override async addLivestock(id: string, input: AddLivestockInput, actor: string) {
    await this.ensure();
    await this.refresh(id);
    const value = await super.addLivestock(id, input, actor);
    await this.writeProfile(value, input.expectedVersion);
    return value;
  }
  override async reconcileSetup(id: string, setup: PlannerSetupInput, actor: string) {
    await this.ensure();
    await this.refresh(id);
    const value = await super.reconcileSetup(id, setup, actor);
    await this.writeProfile(value, value.version - 1);
    return value;
  }
  override async correct(id: string, input: CorrectionInput, actor: string) {
    await this.ensure();
    await this.refresh(id);
    const value = await super.correct(id, input, actor);
    await this.writeProfile(value, input.expectedVersion);
    return value;
  }
  override async audit(id: string) {
    await this.ensure();
    return super.audit(id);
  }
  override async corrections(id: string) {
    await this.ensure();
    return super.corrections(id);
  }
}
