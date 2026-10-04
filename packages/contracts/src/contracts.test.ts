import { describe, expect, it } from 'vitest';
import {
  AddCropSchema,
  CreateFarmSchema,
  CreateTaskTemplateSchema,
  LocalSubmissionSchema,
  PlannerSetupInputSchema,
  CreateReviewSchema,
} from './index.js';

describe('farm contracts', () => {
  it('keeps unknown distinct from an omitted variety value', () => {
    const value = AddCropSchema.parse({
      expectedVersion: 1,
      placeId: '018f2ca4-2d72-7d7e-8a2f-362f2abf5721',
      cropName: 'Pigeon pea',
    });
    expect(value.varietyState).toBe('unknown');
    expect(value.varietyValue).toBeNull();
  });

  it('defaults the pilot languages without requiring exhaustive setup', () => {
    const value = CreateFarmSchema.parse({
      name: 'Lindeni Farm',
      locality: 'Neno',
      plannerLabel: 'Kelton — planner/reviewer',
      operatorLabel: 'Muhammad — operator',
    });
    expect(value.countryCode).toBe('MW');
    expect(value.operatorLanguage).toBe('ny');
  });

  it('enforces required voice and photo evidence templates', () => {
    expect(() =>
      CreateTaskTemplateSchema.parse({
        name: 'Observation',
        decisionPurpose: 'Review reality',
        evidence: { minimumPhotos: 1, voiceRequired: false, markerRequired: false },
      }),
    ).toThrow();
  });

  it('rejects an unplanned report without voice and photo evidence', () => {
    expect(() =>
      LocalSubmissionSchema.parse({
        id: crypto.randomUUID(),
        kind: 'unplanned',
        taskId: null,
        assignmentSnapshot: null,
        farmId: crypto.randomUUID(),
        placeId: crypto.randomUUID(),
        placeLabel: 'Field',
        markerId: null,
        markerLabel: null,
        operatorLabel: 'Muhammad',
        actualPerformer: 'Muhammad',
        media: [],
        capturedAt: new Date().toISOString(),
        syncState: 'pending',
      }),
    ).toThrow();
  });

  it('accepts a livestock-only planner setup without requiring places yet', () => {
    expect(
      PlannerSetupInputSchema.parse({
        planner: 'Mwaya',
        operator: 'Family operator',
        operatorLanguage: 'Chichewa',
        farm: 'Maone family piggery',
        location: 'Maone, Limbe',
        date: '2026-09-01',
        livestock: [{ type: 'Pigs' }],
      }),
    ).toMatchObject({
      crops: [],
      places: [],
      livestock: [{ type: 'Pigs', identifier: '', place: '', count: null, countState: 'unknown' }],
    });
  });

  it('requires voice feedback only when a review is shared', () => {
    expect(
      CreateReviewSchema.parse({ evidenceSufficient: true, outcome: 'accepted', shared: false }),
    ).toMatchObject({ shared: false, feedbackAudioUri: null });
    expect(() =>
      CreateReviewSchema.parse({ evidenceSufficient: true, outcome: 'accepted', shared: true }),
    ).toThrow(/voice feedback/i);
  });
});
