import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SyncRequestSchema, type PlannerTask } from '@munda/contracts';
import { forecastMatchesLocation } from './weather-linking.js';
import { WorkRepository } from './work-repository.js';
import {
  forecastFixture,
  saveWeatherObservation,
  weatherFarmFixture,
} from './weather-linking.fixtures.js';

// Historical forecast linkage regressions through public repository operations.
const farmId = randomUUID();
const placeId = randomUUID();
const confirmation = (confirmedText: string) => ({ confirmedText, confirmedBy: 'Planner' });
const repository = () => new WorkRepository('');
function completeReview(
  work: WorkRepository,
  id: string,
  confirmation?: Parameters<WorkRepository['completeReviewedSubmission']>[2],
) {
  return work.completeReviewedSubmission(
    farmId,
    id,
    confirmation,
    weatherFarmFixture(farmId, placeId),
  );
}
async function reviewed(
  work: WorkRepository,
  text: string,
  capturedAt?: string,
  task?: PlannerTask,
) {
  const observation = await saveWeatherObservation(work, farmId, placeId, capturedAt, text, task);
  return (await completeReview(work, observation.id, confirmation(text))).submission;
}
async function assignedTask(work: WorkRepository, changes: Partial<PlannerTask> = {}) {
  return (await work.addPlannerTask(farmId, {
    planId: null,
    planTitle: null,
    title: 'Inspect the field',
    subject: 'Crop',
    instrumentKind: null,
    dueDate: null,
    placeId,
    placeLabel: 'Lower field',
    instructionAudioUri: 'media://instruction',
    instructionRecordingId: randomUUID(),
    reportPromptAudioUri: 'media://prompt',
    reportPromptRecordingId: randomUUID(),
    minimumPhotos: 1,
    markerRequired: false,
    performerRequired: true,
    origin: 'manual',
    suggestionId: null,
    provenance: ['human:planner'],
    ...changes,
  }))!;
}

describe('weather-link pressure tests / in-memory public operations', () => {
  it.each(['RAIN', 'weather', 'storm', 'temperature', 'wind', 'dry spell', 'soil moisture'])(
    'links the current keyword %s',
    async (word) => {
      const work = repository();
      const snapshot = await work.addWeatherSnapshot(farmId, forecastFixture());
      expect((await reviewed(work, `Observed ${word} today.`)).weatherSnapshotId).toBe(snapshot.id);
    },
  );
  it.each([
    'The olive trees were watered today.',
    'Irrigation was completed.',
    'The crop is wilting.',
    'There is a drought.',
    'Kunagwa mvula.',
  ])('links explicit weather/water terms in: %s', async (text) => {
    const work = repository();
    const snapshot = await work.addWeatherSnapshot(farmId, forecastFixture());
    expect((await reviewed(work, text)).weatherSnapshotId).toBe(snapshot.id);
  });
  it.each([
    'We repaired the window.',
    'We cleaned the drain.',
    'The grain store was swept.',
    'We completed training.',
  ])('does not match an embedded substring in: %s', async (text) => {
    const work = repository();
    await work.addWeatherSnapshot(farmId, forecastFixture());
    expect((await reviewed(work, text)).weatherSnapshotId).toBeNull();
  });
  it('does not link before review and rejects unconfirmed review without partial writes', async () => {
    const work = repository();
    await work.addWeatherSnapshot(farmId, forecastFixture());
    const observation = await saveWeatherObservation(work, farmId, placeId);
    expect((await work.reportById(farmId, observation.id))?.weatherSnapshotId ?? null).toBeNull();
    await expect(completeReview(work, observation.id)).rejects.toThrow('human confirmation');
    expect((await work.get(farmId)).reviews).toEqual([]);
  });
  it('uses confirmed text rather than the machine draft', async () => {
    const work = repository();
    await work.addWeatherSnapshot(farmId, forecastFixture());
    const observation = await saveWeatherObservation(
      work,
      farmId,
      placeId,
      undefined,
      'It rained.',
    );
    expect(
      (await completeReview(work, observation.id, confirmation('The fence was repaired.')))
        .submission.weatherSnapshotId,
    ).toBeNull();
  });
  it('supports manual confirmation changing an irrelevant draft into relevant evidence', async () => {
    const work = repository();
    const snapshot = await work.addWeatherSnapshot(farmId, forecastFixture());
    const observation = await saveWeatherObservation(
      work,
      farmId,
      placeId,
      undefined,
      'The fence was repaired.',
    );
    expect(
      (await completeReview(work, observation.id, confirmation('It rained.'))).submission
        .weatherSnapshotId,
    ).toBe(snapshot.id);
  });
  it.each(['2026-10-21T22:00:00.000Z', '2026-10-26T21:59:59.999Z'])(
    'includes local-date boundary %s',
    async (capturedAt) => {
      const work = repository();
      const snapshot = await work.addWeatherSnapshot(
        farmId,
        forecastFixture('2026-10-22', '2026-10-21T18:00:00.000Z'),
      );
      expect((await reviewed(work, 'It rained.', capturedAt)).weatherSnapshotId).toBe(snapshot.id);
    },
  );
  it.each(['2026-10-21T21:59:59.999Z', '2026-10-26T22:00:00.000Z'])(
    'excludes local date outside coverage %s',
    async (capturedAt) => {
      const work = repository();
      await work.addWeatherSnapshot(
        farmId,
        forecastFixture('2026-10-22', '2026-10-21T18:00:00.000Z'),
      );
      expect((await reviewed(work, 'It rained.', capturedAt)).weatherSnapshotId).toBeNull();
    },
  );
  it('saves a weather-relevant review when no forecast is available', async () => {
    expect((await reviewed(repository(), 'It rained.')).weatherSnapshotId).toBeNull();
  });
  it('selects the latest eligible retrieval, not the latest inserted snapshot or a newer noncovering forecast', async () => {
    const work = repository();
    const latest = await work.addWeatherSnapshot(
      farmId,
      forecastFixture('2026-10-22', '2026-10-22T09:00:00.000Z'),
    );
    await work.addWeatherSnapshot(
      farmId,
      forecastFixture('2026-10-22', '2026-10-22T06:00:00.000Z'),
    );
    await work.addWeatherSnapshot(
      farmId,
      forecastFixture('2026-10-23', '2026-10-23T06:00:00.000Z'),
    );
    expect((await reviewed(work, 'It rained.')).weatherSnapshotId).toBe(latest.id);
  });
  it("never borrows another farm's saved snapshots", async () => {
    const work = repository();
    await work.addWeatherSnapshot(randomUUID(), forecastFixture());
    expect((await reviewed(work, 'It rained.')).weatherSnapshotId).toBeNull();
  });
  it.each([
    { instrumentKind: 'rain-gauge' as const },
    { title: 'Inspect after rain' },
    { subject: 'Soil moisture' },
  ])('uses planned-task relevance %j with neutral report text', async (changes) => {
    const work = repository();
    const snapshot = await work.addWeatherSnapshot(farmId, forecastFixture());
    const task = await assignedTask(work, changes);
    expect((await reviewed(work, 'Inspection complete.', undefined, task)).weatherSnapshotId).toBe(
      snapshot.id,
    );
  });
  it('does not inherit weather relevance from the plan goal', async () => {
    const work = repository();
    await work.addWeatherSnapshot(farmId, forecastFixture());
    const plan = await work.addPlan(farmId, {
      title: 'Water management',
      goalStatement: 'Monitor soil moisture after rain',
      season: 'Current',
      actions: ['Inspect'],
      riskNote: null,
      source: 'manual',
      provenance: ['human:planner'],
    });
    const task = await assignedTask(work, { planId: plan.id, planTitle: plan.title });
    expect(
      (await reviewed(work, 'Inspection complete.', undefined, task)).weatherSnapshotId,
    ).toBeNull();
  });
  it('rejects a later retrieval and keeps the forecast available at capture', async () => {
    const work = repository();
    const first = await work.addWeatherSnapshot(farmId, forecastFixture());
    await work.addWeatherSnapshot(
      farmId,
      forecastFixture('2026-10-22', '2026-10-22T18:00:00.000Z'),
    );
    expect((await reviewed(work, 'It rained.', '2026-10-22T10:00:00.000Z')).weatherSnapshotId).toBe(
      first.id,
    );
  });
  it("uses the forecast location's local day at UTC midnight", async () => {
    const work = repository();
    const snapshot = await work.addWeatherSnapshot(
      farmId,
      forecastFixture('2026-10-22', '2026-10-21T18:00:00.000Z'),
    );
    const capturedAt = '2026-10-21T23:30:00.000Z'; // 01:30 on 22 October in Malawi.
    expect((await reviewed(work, 'It rained.', capturedAt)).weatherSnapshotId).toBe(snapshot.id);
  });
  it('rejects a same-farm snapshot for a different geographic location', async () => {
    const work = repository();
    await work.addWeatherSnapshot(
      farmId,
      forecastFixture(undefined, undefined, {
        label: 'London',
        latitude: 51.5,
        longitude: -0.1,
        timezone: 'Europe/London',
      }),
    );
    expect((await reviewed(work, 'It rained.')).weatherSnapshotId).toBeNull();
  });
  it("preserves a completed review's original weather link when another forecast is saved", async () => {
    const work = repository();
    const first = await work.addWeatherSnapshot(farmId, forecastFixture());
    const observation = await saveWeatherObservation(work, farmId, placeId);
    expect(
      (await completeReview(work, observation.id, confirmation('It rained.'))).submission
        .weatherSnapshotId,
    ).toBe(first.id);
    await work.addWeatherSnapshot(
      farmId,
      forecastFixture('2026-10-22', '2026-10-22T18:00:00.000Z'),
    );
    expect((await completeReview(work, observation.id)).submission.weatherSnapshotId).toBe(
      first.id,
    );
    expect((await work.get(farmId)).reviews).toHaveLength(1);
  });
  it('pins absence of a snapshot at first review instead of attaching late-arriving weather', async () => {
    const work = repository();
    const observation = await saveWeatherObservation(work, farmId, placeId);
    expect(
      (await completeReview(work, observation.id, confirmation('It rained.'))).submission
        .weatherSnapshotId,
    ).toBeNull();
    await work.addWeatherSnapshot(farmId, forecastFixture());
    expect((await completeReview(work, observation.id)).submission.weatherSnapshotId).toBeNull();
  });
  it('never links a forecast when all retrievals postdate capture', async () => {
    const work = repository();
    await work.addWeatherSnapshot(
      farmId,
      forecastFixture('2026-10-22', '2026-10-22T18:00:00.000Z'),
    );
    expect((await reviewed(work, 'It rained.')).weatherSnapshotId).toBeNull();
  });
  it('does not infer location when the farm context is unavailable', async () => {
    const work = repository();
    await work.addWeatherSnapshot(farmId, forecastFixture());
    const observation = await saveWeatherObservation(work, farmId, placeId);
    expect(
      (await work.completeReviewedSubmission(farmId, observation.id, confirmation('It rained.')))
        .submission.weatherSnapshotId,
    ).toBeNull();
  });
  it.each(['Mars/Unknown', ''])(
    'skips a malformed legacy timezone %j without blocking review',
    async (timezone) => {
      const work = repository();
      const forecast = forecastFixture();
      forecast.location.timezone = timezone;
      await work.addWeatherSnapshot(farmId, forecast);
      expect((await reviewed(work, 'It rained.')).weatherSnapshotId).toBeNull();
    },
  );
  it('requires an actual daily forecast entry rather than merely a covering envelope', async () => {
    const work = repository();
    const forecast = forecastFixture();
    forecast.days[0]!.date = '2026-10-21';
    await work.addWeatherSnapshot(farmId, forecast);
    expect((await reviewed(work, 'It rained.')).weatherSnapshotId).toBeNull();
  });
  it('uses recorded named-locality components when place coordinates are unknown', () => {
    const farm = weatherFarmFixture(farmId, placeId);
    farm.locality = 'Neno, Malawi';
    farm.places[0]!.latitude = null;
    farm.places[0]!.longitude = null;
    const forecast = forecastFixture();
    forecast.location.label = 'Neno, Southern Region, Malawi';
    expect(forecastMatchesLocation(forecast, farm, placeId)).toBe(true);
    forecast.location.label = 'Neno, Another Country';
    expect(forecastMatchesLocation(forecast, farm, placeId)).toBe(false);
    forecast.location.label = 'Nenother, Malawi';
    expect(forecastMatchesLocation(forecast, farm, placeId)).toBe(false);
  });
  it('does not use the farm-locality label to override different recorded place coordinates', () => {
    const farm = weatherFarmFixture(farmId, placeId);
    farm.locality = 'Neno, Malawi';
    const forecast = forecastFixture();
    forecast.location.label = 'Neno, Malawi';
    forecast.location.latitude = -16;
    expect(forecastMatchesLocation(forecast, farm, placeId)).toBe(false);
  });
  it('does not trust weather provenance supplied by a synchronizing client', async () => {
    const work = repository();
    const snapshot = await work.addWeatherSnapshot(farmId, forecastFixture());
    const sample = await saveWeatherObservation(work, farmId, placeId);
    const untrusted = { ...sample, id: randomUUID(), weatherSnapshotId: snapshot.id };
    await work.sync(farmId, SyncRequestSchema.parse({ submissions: [untrusted] }));
    expect((await work.reportById(farmId, untrusted.id))?.weatherSnapshotId).toBeNull();
  });
  it('links a verified district fallback and retains the exact provider resolution', async () => {
    const work = repository();
    const forecast = forecastFixture();
    forecast.location = {
      ...forecast.location,
      label: 'Neno, Southern Region, Malawi',
      requestedLocation: 'Magaleta, Neno',
      countryCode: 'MW',
    };
    const snapshot = await work.addWeatherSnapshot(farmId, forecast);
    const farm = weatherFarmFixture(farmId, placeId);
    farm.locality = 'Magaleta, Neno';
    farm.places[0]!.latitude = null;
    farm.places[0]!.longitude = null;
    const observation = await saveWeatherObservation(work, farmId, placeId);
    const result = await work.completeReviewedSubmission(
      farmId,
      observation.id,
      confirmation('It rained.'),
      farm,
    );
    expect(result.submission.weatherSnapshotId).toBe(snapshot.id);
    expect((await work.get(farmId)).weatherSnapshots[0]!.forecast).toMatchObject({
      location: {
        requestedLocation: 'Magaleta, Neno',
        countryCode: 'MW',
        label: 'Neno, Southern Region, Malawi',
      },
    });
    farm.locality = 'Lindeni, Neno';
    expect(forecastMatchesLocation(forecast, farm, placeId)).toBe(false);
  });
  it('does not use named fallback provenance to override exact GPS checks', () => {
    const farm = weatherFarmFixture(farmId, placeId);
    const forecast = forecastFixture();
    forecast.location = {
      ...forecast.location,
      latitude: 51.5,
      longitude: -0.1,
      requestedLocation: farm.locality,
      countryCode: 'MW',
    };
    expect(forecastMatchesLocation(forecast, farm, placeId)).toBe(false);
  });
  it('does not infer a district fallback from legacy forecast labels alone', () => {
    const farm = weatherFarmFixture(farmId, placeId);
    farm.locality = 'Magaleta, Neno';
    farm.places[0]!.latitude = null;
    farm.places[0]!.longitude = null;
    const forecast = forecastFixture();
    forecast.location.label = 'Neno, Southern Region, Malawi';
    expect(forecastMatchesLocation(forecast, farm, placeId)).toBe(false);
  });
});
