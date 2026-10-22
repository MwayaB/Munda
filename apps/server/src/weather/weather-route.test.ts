import { describe, expect, it } from 'vitest';
import type { WeatherForecast } from '@munda/contracts';
import { createApp } from '../app.js';
import { MemoryFarmRepository } from '../domain/farm-repository.js';
import { forecastFixture } from '../domain/weather-linking.fixtures.js';
import type { WeatherProvider } from './provider.js';

describe('weather route', () => {
  it('returns the normalized backend forecast', async () => {
    const forecast: WeatherForecast = {
      location: {
        label: 'Neno, Malawi',
        latitude: -15.4,
        longitude: 34.65,
        timezone: 'Africa/Blantyre',
      },
      days: Array.from({ length: 5 }, (_, index) => ({
        date: `2026-09-0${index + 1}`,
        temperatureMaxC: 27,
        temperatureMinC: 18,
        precipitationProbabilityPercent: 40,
        precipitationMm: 2,
        weatherCode: 61,
        condition: 'Rain',
      })),
      source: {
        provider: 'Open-Meteo',
        model: 'Best match',
        retrievedAt: '2026-09-01T06:00:00.000Z',
      },
    };
    const weather: WeatherProvider = { forecast: async () => forecast };
    const app = createApp(new MemoryFarmRepository(), weather);
    const response = await app.inject({
      method: 'GET',
      url: '/api/weather?location=Neno%2C%20Malawi',
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(forecast);
    expect(response.headers['cache-control']).toBe('private, max-age=900, stale-if-error=21600');
  });

  it('rejects a request without a location', async () => {
    const app = createApp(new MemoryFarmRepository(), { forecast: async () => Promise.reject() });
    const response = await app.inject({ method: 'GET', url: '/api/weather' });
    expect(response.statusCode).toBe(400);
  });
  it.each([false, true])(
    'validates farm location before saving a snapshot (wrong location=%s)',
    async (wrong) => {
      const repository = new MemoryFarmRepository();
      const farm = await repository.create({
        name: 'Farm',
        countryCode: 'MW',
        locality: '-15, 35',
        description: null,
        plannerLanguage: 'en',
        operatorLanguage: 'ny',
        plannerLabel: 'Planner',
        operatorLabel: 'Operator',
      });
      const forecast = forecastFixture();
      if (wrong) {
        forecast.location.label = 'London';
        forecast.location.latitude = 51.5;
        forecast.location.longitude = -0.1;
      }
      const app = createApp(repository, { forecast: async () => forecast });
      try {
        const result = await app.inject({
          method: 'GET',
          url: `/api/weather?location=Test&farmId=${farm.id}`,
        });
        expect(result.statusCode).toBe(wrong ? 422 : 200);
        const saved = (
          await app.inject({ method: 'GET', url: `/api/farms/${farm.id}/work` })
        ).json();
        expect(saved.weatherSnapshots).toHaveLength(wrong ? 0 : 1);
      } finally {
        await app.close();
      }
    },
  );
  it.each([
    {
      requestedLocation: 'Magaleta, Neno',
      countryCode: 'MW',
      label: 'Neno, Southern Region, Malawi',
      accepted: true,
    },
    {
      requestedLocation: 'Magaleta, Neno',
      countryCode: 'MW',
      label: 'Magaleta, Southern Region, Malawi',
      accepted: true,
    },
    {
      requestedLocation: 'Lindeni, Neno',
      countryCode: 'MW',
      label: 'Neno, Southern Region, Malawi',
      accepted: false,
    },
    {
      requestedLocation: 'Magaleta, Neno',
      countryCode: 'GB',
      label: 'Neno, Somewhere, United Kingdom',
      accepted: false,
    },
    {
      requestedLocation: 'Magaleta, Neno',
      countryCode: 'MW',
      label: 'Limbe, Southern Region, Malawi',
      accepted: false,
    },
  ])('checks named-location resolution provenance: %j', async ({ accepted, ...resolution }) => {
    const repository = new MemoryFarmRepository();
    const farm = await repository.create({
      name: 'Farm',
      countryCode: 'MW',
      locality: 'Magaleta, Neno',
      description: null,
      plannerLanguage: 'en',
      operatorLanguage: 'ny',
      plannerLabel: 'Planner',
      operatorLabel: 'Operator',
    });
    const forecast = forecastFixture();
    Object.assign(forecast.location, resolution);
    const app = createApp(repository, { forecast: async () => forecast });
    try {
      const response = await app.inject({
        method: 'GET',
        url: `/api/weather?location=Magaleta%2C%20Neno&farmId=${farm.id}`,
      });
      expect(response.statusCode).toBe(accepted ? 200 : 422);
      const work = (await app.inject({ method: 'GET', url: `/api/farms/${farm.id}/work` })).json();
      expect(work.weatherSnapshots).toHaveLength(accepted ? 1 : 0);
      if (accepted) expect(work.weatherSnapshots[0].forecast.location).toMatchObject(resolution);
    } finally {
      await app.close();
    }
  });
});
