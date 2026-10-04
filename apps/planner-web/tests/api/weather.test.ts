import { afterEach, describe, expect, it, vi } from 'vitest';
import { getWeather } from '../../src/app/api.js';

afterEach(() => vi.unstubAllGlobals());

describe('planner weather client', () => {
  it('loads and validates the backend weather response', async () => {
    const forecast = {
      location: {
        label: 'Neno, Southern Region, Malawi',
        latitude: -15.39805,
        longitude: 34.65343,
        timezone: 'Africa/Blantyre',
      },
      days: Array.from({ length: 5 }, (_, index) => ({
        date: `2026-09-0${index + 1}`,
        temperatureMaxC: 27,
        temperatureMinC: 17,
        precipitationProbabilityPercent: 5,
        precipitationMm: 0,
        weatherCode: 0,
        condition: 'Clear',
      })),
      source: {
        provider: 'Open-Meteo',
        model: 'Best match',
        retrievedAt: '2026-09-01T06:00:00.000Z',
      },
    };
    const requestedUrls: string[] = [];
    const fetcher = vi.fn(async (input: string | URL | Request) => {
      requestedUrls.push(String(input));
      return new Response(JSON.stringify(forecast), { status: 200 });
    });
    vi.stubGlobal('fetch', fetcher);

    await expect(getWeather('Neno, Malawi')).resolves.toEqual(forecast);
    expect(requestedUrls[0]).toContain('/api/weather?location=Neno%2C+Malawi');
  });
});
