import { describe, expect, it } from 'vitest';
import type { WeatherForecast } from '@munda/contracts';
import { createApp } from '../app.js';
import { MemoryFarmRepository } from '../domain/farm-repository.js';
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
});
