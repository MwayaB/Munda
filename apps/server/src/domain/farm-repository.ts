import { randomUUID } from 'node:crypto';
import type {
  AddCropInput,
  AddLivestockInput,
  AddPlaceInput,
  CorrectionInput,
  CreateFarmInput,
  FarmProfile,
  Place,
  PlannerSetupInput,
} from '@munda/contracts';

export type AuditEvent = {
  id: string;
  farmId: string | null;
  actorId: string | null;
  eventType: string;
  entityType: string | null;
  entityId: string | null;
  occurredAt: string;
  metadata: Record<string, unknown>;
};

export type CorrectionRecord = {
  id: string;
  farmId: string;
  entityType: string;
  entityId: string;
  field: string;
  previousValue: unknown;
  newValue: unknown;
  reasonCode: string;
  reasonNote: string | null;
  appliedBy: string;
  appliedAt: string;
};

function now() {
  return new Date().toISOString();
}

function readiness(profile: Omit<FarmProfile, 'readiness'>): FarmProfile['readiness'] {
  const goalsReady = Boolean(
    profile.name &&
    profile.locality &&
    profile.plannerLabel &&
    profile.operatorLabel &&
    profile.places.length &&
    (profile.crops.length || profile.livestock.length),
  );
  const limitations: string[] = [];
  if (!profile.places.length) limitations.push('Add at least one locally meaningful place.');
  if (!profile.crops.length && !profile.livestock.length)
    limitations.push('Add at least one crop or livestock group.');
  limitations.push('Farm instrumentation has not started.');
  limitations.push('Observation provenance has not been established.');
  return {
    goalsReady,
    operatorReady: false,
    observationReady: false,
    syncReady: false,
    limitations,
  };
}

export class FarmNotFoundError extends Error {}
export class VersionConflictError extends Error {
  constructor(public readonly currentVersion: number) {
    super(`Farm profile changed; current version is ${currentVersion}.`);
  }
}
export class InvariantError extends Error {}

export interface FarmRepository {
  list(): Promise<FarmProfile[]>;
  get(id: string): Promise<FarmProfile>;
  create(input: CreateFarmInput): Promise<FarmProfile>;
  addPlace(farmId: string, input: AddPlaceInput, actorId: string): Promise<FarmProfile>;
  addCrop(farmId: string, input: AddCropInput, actorId: string): Promise<FarmProfile>;
  addLivestock(farmId: string, input: AddLivestockInput, actorId: string): Promise<FarmProfile>;
  reconcileSetup(farmId: string, setup: PlannerSetupInput, actorId: string): Promise<FarmProfile>;
  correct(farmId: string, input: CorrectionInput, actorId: string): Promise<FarmProfile>;
  audit(farmId: string): Promise<AuditEvent[]>;
  corrections(farmId: string): Promise<CorrectionRecord[]>;
}

export class MemoryFarmRepository implements FarmRepository {
  protected farms = new Map<string, FarmProfile>();
  protected auditEvents: AuditEvent[] = [];
  protected correctionRecords: CorrectionRecord[] = [];

  async list() {
    return [...this.farms.values()].map((f) => structuredClone(f));
  }

  async get(id: string) {
    const farm = this.farms.get(id);
    if (!farm) throw new FarmNotFoundError(`Farm ${id} was not found.`);
    return structuredClone(farm);
  }

  async create(input: CreateFarmInput) {
    const farmId = randomUUID();
    const timestamp = now();
    const base = {
      id: farmId,
      name: input.name,
      countryCode: input.countryCode.toUpperCase(),
      locality: input.locality,
      description: input.description,
      plannerLanguage: input.plannerLanguage,
      operatorLanguage: input.operatorLanguage,
      plannerLabel: input.plannerLabel,
      operatorLabel: input.operatorLabel,
      version: 1,
      createdAt: timestamp,
      places: [],
      crops: [],
      livestock: [],
    };
    const profile: FarmProfile = { ...base, readiness: readiness(base) };
    this.farms.set(farmId, profile);
    this.recordAudit(farmId, null, 'farm.created', 'farm', farmId, {
      version: 1,
      actorLabel: input.plannerLabel,
    });
    return structuredClone(profile);
  }

  async addPlace(farmId: string, input: AddPlaceInput, actorId: string) {
    const farm = await this.mutable(farmId);
    if (farm.version !== input.expectedVersion) throw new VersionConflictError(farm.version);
    if (
      input.parentPlaceId &&
      !farm.places.some((p) => p.id === input.parentPlaceId && !p.validTo)
    ) {
      throw new InvariantError('Parent place must be active on this farm.');
    }
    if (
      input.shortCode &&
      farm.places.some((p) =>
        p.identifiers.some(
          (i) =>
            i.type === 'short_code' &&
            !i.validTo &&
            i.value.toLowerCase() === input.shortCode?.toLowerCase(),
        ),
      )
    ) {
      throw new InvariantError('Active place short codes must be unique within the farm.');
    }
    const timestamp = now();
    const placeId = randomUUID();
    const identifiers: Place['identifiers'] = [
      {
        id: randomUUID(),
        type: 'local_name' as const,
        value: input.localName,
        language: null,
        isPrimary: true,
        validFrom: timestamp,
        validTo: null,
      },
    ];
    if (input.shortCode)
      identifiers.push({
        id: randomUUID(),
        type: 'short_code' as const,
        value: input.shortCode,
        language: null,
        isPrimary: true,
        validFrom: timestamp,
        validTo: null,
      });
    if (input.spokenDescriptor)
      identifiers.push({
        id: randomUUID(),
        type: 'spoken_descriptor' as const,
        value: input.spokenDescriptor,
        language: farm.operatorLanguage,
        isPrimary: true,
        validFrom: timestamp,
        validTo: null,
      });
    farm.places.push({
      id: placeId,
      parentPlaceId: input.parentPlaceId,
      placeType: input.placeType,
      locationDescription: input.locationDescription,
      latitude: input.latitude,
      longitude: input.longitude,
      validFrom: timestamp,
      validTo: null,
      identifiers,
    });
    this.commit(farm, input.expectedVersion);
    this.recordAudit(farmId, actorId, 'place.added', 'place', placeId, { version: farm.version });
    return structuredClone(farm);
  }

  async addCrop(farmId: string, input: AddCropInput, actorId: string) {
    const farm = await this.mutable(farmId);
    if (farm.version !== input.expectedVersion) throw new VersionConflictError(farm.version);
    if (!farm.places.some((p) => p.id === input.placeId && !p.validTo))
      throw new InvariantError('Crop presence requires an active place.');
    const cropId = randomUUID();
    farm.crops.push({
      id: cropId,
      placeId: input.placeId,
      cropName: input.cropName,
      normalizedName: null,
      varietyValue: input.varietyValue,
      varietyState: input.varietyState,
      stageValue: input.stageValue,
      plantingDate: input.plantingDate,
      plantingDateState: input.plantingDateState,
      validFrom: now(),
      validTo: null,
    });
    this.commit(farm, input.expectedVersion);
    this.recordAudit(farmId, actorId, 'crop_presence.added', 'crop_presence', cropId, {
      version: farm.version,
    });
    return structuredClone(farm);
  }

  async addLivestock(farmId: string, input: AddLivestockInput, actorId: string) {
    const farm = await this.mutable(farmId);
    if (farm.version !== input.expectedVersion) throw new VersionConflictError(farm.version);
    if (!farm.places.some((place) => place.id === input.placeId && !place.validTo))
      throw new InvariantError('Livestock presence requires an active place.');
    const livestockId = randomUUID();
    farm.livestock.push({
      id: livestockId,
      placeId: input.placeId,
      livestockType: input.livestockType,
      identifier: input.identifier,
      count: input.count,
      countState: input.countState,
      validFrom: now(),
      validTo: null,
    });
    this.commit(farm, input.expectedVersion);
    this.recordAudit(
      farmId,
      actorId,
      'livestock_presence.added',
      'livestock_presence',
      livestockId,
      {
        version: farm.version,
      },
    );
    return structuredClone(farm);
  }

  async reconcileSetup(farmId: string, setup: PlannerSetupInput, actorId: string) {
    const farm = await this.mutable(farmId);
    const expectedVersion = farm.version;
    const timestamp = now();
    farm.name = setup.farm;
    farm.locality = setup.location;
    farm.plannerLabel = setup.planner;
    farm.operatorLabel = setup.operator;
    farm.operatorLanguage = setup.operatorLanguage;
    farm.description = setup.goal || null;
    const requestedPlaces = [
      ...new Set(
        [
          ...setup.places,
          ...setup.crops.map((crop) => crop.place),
          ...setup.livestock.map((group) => group.place),
        ]
          .map((value) => value.trim())
          .filter(Boolean),
      ),
    ];
    if (!requestedPlaces.length && (setup.crops.length || setup.livestock.length))
      requestedPlaces.push('Farm generally');
    const activePlaces = farm.places.filter((place) => !place.validTo);
    for (const place of activePlaces) {
      const name = place.identifiers.find(
        (identifier) => identifier.type === 'local_name' && !identifier.validTo,
      )?.value;
      if (name && !requestedPlaces.includes(name)) place.validTo = timestamp;
    }
    for (const name of requestedPlaces) {
      if (
        activePlaces.some((place) =>
          place.identifiers.some(
            (identifier) =>
              identifier.type === 'local_name' && !identifier.validTo && identifier.value === name,
          ),
        )
      )
        continue;
      farm.places.push({
        id: randomUUID(),
        parentPlaceId: null,
        placeType: 'farm_place',
        locationDescription: null,
        latitude: null,
        longitude: null,
        validFrom: timestamp,
        validTo: null,
        identifiers: [
          {
            id: randomUUID(),
            type: 'local_name',
            value: name,
            language: null,
            isPrimary: true,
            validFrom: timestamp,
            validTo: null,
          },
        ],
      });
    }
    const currentPlaces = farm.places.filter((place) => !place.validTo);
    const defaultPlace = currentPlaces[0];
    const requestedCrops = setup.crops.filter((crop) => crop.name.trim());
    const cropPlace = (crop: (typeof requestedCrops)[number]) =>
      currentPlaces.find((place) =>
        place.identifiers.some(
          (identifier) =>
            identifier.type === 'local_name' &&
            !identifier.validTo &&
            identifier.value === crop.place.trim(),
        ),
      ) ?? defaultPlace;
    const requestedCropKeys = new Set(
      requestedCrops.map((crop) => `${crop.name.trim()}::${cropPlace(crop)?.id ?? ''}`),
    );
    for (const crop of farm.crops.filter((item) => !item.validTo))
      if (!requestedCropKeys.has(`${crop.cropName}::${crop.placeId}`)) crop.validTo = timestamp;
    for (const crop of requestedCrops) {
      const cropName = crop.name.trim();
      const place = cropPlace(crop);
      if (!place) throw new InvariantError('Crop setup requires a farm place.');
      const existing = farm.crops.find(
        (presence) =>
          !presence.validTo && presence.cropName === cropName && presence.placeId === place.id,
      );
      if (existing) {
        existing.varietyValue = crop.variety.trim() || null;
        existing.varietyState = crop.variety.trim() ? 'confirmed' : 'unknown';
        continue;
      }
      farm.crops.push({
        id: randomUUID(),
        placeId: place.id,
        cropName,
        normalizedName: null,
        varietyValue: crop.variety.trim() || null,
        varietyState: crop.variety.trim() ? 'confirmed' : 'unknown',
        stageValue: null,
        plantingDate: null,
        plantingDateState: 'unknown',
        validFrom: timestamp,
        validTo: null,
      });
    }
    const requestedLivestock = setup.livestock.filter((group) => group.type.trim());
    for (const group of farm.livestock.filter((item) => !item.validTo)) {
      if (
        !requestedLivestock.some(
          (candidate) =>
            candidate.type === group.livestockType &&
            candidate.identifier === (group.identifier ?? ''),
        )
      )
        group.validTo = timestamp;
    }
    for (const group of requestedLivestock) {
      if (
        farm.livestock.some(
          (item) =>
            !item.validTo &&
            item.livestockType === group.type &&
            (item.identifier ?? '') === group.identifier,
        )
      )
        continue;
      const place =
        currentPlaces.find((candidate) =>
          candidate.identifiers.some(
            (identifier) =>
              !identifier.validTo &&
              identifier.type === 'local_name' &&
              identifier.value === group.place,
          ),
        ) ?? defaultPlace;
      if (!place) throw new InvariantError('Livestock setup requires a farm place.');
      farm.livestock.push({
        id: randomUUID(),
        placeId: place.id,
        livestockType: group.type,
        identifier: group.identifier || null,
        count: group.count,
        countState: group.countState,
        validFrom: timestamp,
        validTo: null,
      });
    }
    this.commit(farm, expectedVersion);
    this.recordAudit(farmId, actorId, 'farm.setup_reconciled', 'farm', farmId, {
      version: farm.version,
    });
    return structuredClone(farm);
  }

  async correct(farmId: string, input: CorrectionInput, actorId: string) {
    const farm = await this.mutable(farmId);
    if (farm.version !== input.expectedVersion) throw new VersionConflictError(farm.version);
    let previousValue: unknown;
    if (input.entityType === 'farm') {
      if (!['name', 'locality', 'description'].includes(input.field))
        throw new InvariantError('This farm field cannot be corrected through the MVP API.');
      previousValue = (farm as unknown as Record<string, unknown>)[input.field];
      (farm as unknown as Record<string, unknown>)[input.field] = input.newValue;
    } else if (input.entityType === 'place_identifier') {
      const identifier = farm.places
        .flatMap((p) => p.identifiers)
        .find((i) => i.id === input.entityId && !i.validTo);
      if (!identifier || input.field !== 'value' || typeof input.newValue !== 'string')
        throw new InvariantError('Unsupported place identifier correction.');
      const correctedValue = input.newValue;
      if (
        identifier.type === 'short_code' &&
        farm.places.some((p) =>
          p.identifiers.some(
            (i) =>
              i.id !== identifier.id &&
              i.type === 'short_code' &&
              !i.validTo &&
              i.value.toLowerCase() === correctedValue.toLowerCase(),
          ),
        )
      ) {
        throw new InvariantError('Active place short codes must be unique within the farm.');
      }
      previousValue = identifier.value;
      identifier.validTo = now();
      const place = farm.places.find((p) => p.identifiers.some((i) => i.id === identifier.id));
      place?.identifiers.push({
        ...identifier,
        id: randomUUID(),
        value: correctedValue,
        validFrom: now(),
        validTo: null,
      });
    } else if (input.entityType === 'crop_presence') {
      const crop = farm.crops.find((c) => c.id === input.entityId && !c.validTo);
      if (
        !crop ||
        !['cropName', 'varietyValue', 'varietyState', 'stageValue'].includes(input.field)
      )
        throw new InvariantError('Unsupported crop correction.');
      previousValue = (crop as unknown as Record<string, unknown>)[input.field];
      (crop as unknown as Record<string, unknown>)[input.field] = input.newValue;
    } else {
      const group = farm.livestock.find((item) => item.id === input.entityId && !item.validTo);
      if (!group || !['livestockType', 'identifier', 'count', 'countState'].includes(input.field))
        throw new InvariantError('Unsupported livestock correction.');
      previousValue = (group as unknown as Record<string, unknown>)[input.field];
      (group as unknown as Record<string, unknown>)[input.field] = input.newValue;
    }
    this.commit(farm, input.expectedVersion);
    const correction: CorrectionRecord = {
      id: randomUUID(),
      farmId,
      entityType: input.entityType,
      entityId: input.entityId,
      field: input.field,
      previousValue,
      newValue: input.newValue,
      reasonCode: input.reasonCode,
      reasonNote: input.reasonNote,
      appliedBy: actorId,
      appliedAt: now(),
    };
    this.correctionRecords.push(correction);
    this.recordAudit(farmId, actorId, 'context.corrected', input.entityType, input.entityId, {
      correctionId: correction.id,
      field: input.field,
      version: farm.version,
    });
    return structuredClone(farm);
  }

  async audit(farmId: string) {
    return structuredClone(this.auditEvents.filter((event) => event.farmId === farmId));
  }

  async corrections(farmId: string) {
    return structuredClone(this.correctionRecords.filter((record) => record.farmId === farmId));
  }

  private async mutable(id: string) {
    return structuredClone(await this.get(id));
  }

  private commit(farm: FarmProfile, expectedVersion?: number) {
    const currentVersion = this.farms.get(farm.id)?.version;
    if (expectedVersion !== undefined && currentVersion !== expectedVersion)
      throw new VersionConflictError(currentVersion ?? expectedVersion);
    farm.version += 1;
    const { readiness: _old, ...withoutReadiness } = farm;
    farm.readiness = readiness(withoutReadiness);
    this.farms.set(farm.id, structuredClone(farm));
  }

  private recordAudit(
    farmId: string | null,
    actorId: string | null,
    eventType: string,
    entityType: string | null,
    entityId: string | null,
    metadata: Record<string, unknown>,
  ) {
    this.auditEvents.push({
      id: randomUUID(),
      farmId,
      actorId,
      eventType,
      entityType,
      entityId,
      occurredAt: now(),
      metadata,
    });
  }
}
