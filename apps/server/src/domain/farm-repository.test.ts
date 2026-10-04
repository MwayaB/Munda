import { describe, expect, it } from 'vitest';
import { MemoryFarmRepository } from './farm-repository.js';

const input = {
  name: 'Pilot farm',
  locality: 'Malawi',
  countryCode: 'MW',
  description: null,
  plannerLanguage: 'en',
  operatorLanguage: 'ny',
  plannerLabel: 'Planner',
  operatorLabel: 'Operator',
};

describe('farm context reconciliation', () => {
  it('writes every setup place, crop and livestock group into canonical farm records', async () => {
    const repository = new MemoryFarmRepository();
    const farm = await repository.create(input);
    const reconciled = await repository.reconcileSetup(
      farm.id,
      {
        planner: 'Planner',
        operator: 'Operator',
        operatorLanguage: 'ny',
        farm: 'Pilot farm',
        location: 'Malawi',
        useLocation: false,
        water: ['Rain-fed'],
        date: '2026-09-08',
        crops: [
          { name: 'Maize', variety: 'SC 403', place: 'Yard' },
          { name: 'Pigeon peas', variety: 'Local selection', place: 'Piggery' },
        ],
        livestock: [
          {
            type: 'Pigs',
            identifier: 'Growers',
            place: 'Piggery',
            count: 6,
            countState: 'confirmed',
          },
          { type: 'Chickens', identifier: '', place: 'Yard', count: null, countState: 'unknown' },
        ],
        goal: 'Establish the farm baseline',
        places: ['Piggery', 'Yard'],
      },
      farm.id,
    );
    expect(reconciled.places.filter((place) => !place.validTo)).toHaveLength(2);
    expect(reconciled.crops.filter((crop) => !crop.validTo).map((crop) => crop.cropName)).toEqual([
      'Maize',
      'Pigeon peas',
    ]);
    expect(reconciled.crops.filter((crop) => !crop.validTo)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ cropName: 'Maize', varietyValue: 'SC 403' }),
        expect.objectContaining({ cropName: 'Pigeon peas', varietyValue: 'Local selection' }),
      ]),
    );
    expect(reconciled.livestock.filter((group) => !group.validTo)).toMatchObject([
      { livestockType: 'Pigs', identifier: 'Growers', count: 6, countState: 'confirmed' },
      { livestockType: 'Chickens', identifier: null, count: null, countState: 'unknown' },
    ]);
  });

  it('allows one of two concurrent versioned place writes and rejects the stale write', async () => {
    const repository = new MemoryFarmRepository();
    const farm = await repository.create(input);
    const results = await Promise.allSettled([
      repository.addPlace(
        farm.id,
        {
          expectedVersion: farm.version,
          localName: 'Lower field',
          shortCode: null,
          spokenDescriptor: null,
          placeType: 'field',
          parentPlaceId: null,
          locationDescription: null,
          latitude: null,
          longitude: null,
        },
        farm.id,
      ),
      repository.addPlace(
        farm.id,
        {
          expectedVersion: farm.version,
          localName: 'Upper field',
          shortCode: null,
          spokenDescriptor: null,
          placeType: 'field',
          parentPlaceId: null,
          locationDescription: null,
          latitude: null,
          longitude: null,
        },
        farm.id,
      ),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
  });
});
