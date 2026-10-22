import { randomUUID } from 'node:crypto';
import {
  LocalSubmissionSchema,
  SyncRequestSchema,
  WeatherForecastSchema,
  type PlannerTask,
  type FarmProfile,
  type WeatherForecast,
} from '@munda/contracts';
import type { WorkRepository } from './work-repository.js';

/** Deterministic fixtures for exercising public weather/review operations without external services. */
export function forecastFixture(
  startDate = '2026-10-22',
  retrievedAt = '2026-10-22T06:00:00.000Z',
  location: WeatherForecast['location'] = {
    label: 'Farm',
    latitude: -15,
    longitude: 35,
    timezone: 'Africa/Blantyre',
  },
): WeatherForecast {
  return WeatherForecastSchema.parse({
    location,
    days: Array.from({ length: 5 }, (_, index) => ({
      date: new Date(Date.parse(`${startDate}T00:00:00.000Z`) + index * 86_400_000)
        .toISOString()
        .slice(0, 10),
      temperatureMaxC: 28,
      temperatureMinC: 18,
      precipitationProbabilityPercent: 30,
      precipitationMm: 2,
      weatherCode: 61,
      condition: 'Rain',
    })),
    source: { provider: 'Open-Meteo', model: 'Best match', retrievedAt },
  });
}

export async function saveWeatherObservation(
  work: WorkRepository,
  farmId: string,
  placeId: string,
  capturedAt = '2026-10-22T10:00:00.000Z',
  machineText = 'It rained.',
  task?: PlannerTask,
) {
  const submission = LocalSubmissionSchema.parse({
    id: randomUUID(),
    farmId,
    placeId,
    placeLabel: 'Lower field',
    kind: task ? 'assigned' : 'unplanned',
    taskId: task?.id ?? null,
    assignmentSnapshot: task ?? null,
    markerId: null,
    markerLabel: null,
    operatorLabel: 'Operator',
    actualPerformer: 'Seasonal hand',
    capturedAt,
    syncState: 'pending',
    media: ['voice', 'photo'].map((kind) => ({
      id: randomUUID(),
      kind,
      uri: `media://test-${kind}`,
      capturedAt,
      placeId,
      markerLabel: null,
    })),
  });
  await work.sync(farmId, SyncRequestSchema.parse({ submissions: [submission] }));
  await work.recordSubmissionTranscription(farmId, submission.id, {
    sourceAudioUri: submission.media.find((item) => item.kind === 'voice')!.uri,
    sourceLanguage: 'ny',
    outputLanguage: 'en',
    machineText,
    provider: 'pressure-test',
    model: 'fixture',
  });
  return submission;
}

export function weatherFarmFixture(
  farmId: string,
  placeId: string,
): Pick<FarmProfile, 'id' | 'countryCode' | 'locality' | 'places'> {
  return {
    id: farmId,
    locality: '-15, 35',
    countryCode: 'MW',
    places: [
      {
        id: placeId,
        parentPlaceId: null,
        placeType: 'field',
        locationDescription: null,
        latitude: -15,
        longitude: 35,
        validFrom: '2026-01-01T00:00:00.000Z',
        validTo: null,
        identifiers: [],
      },
    ],
  };
}
