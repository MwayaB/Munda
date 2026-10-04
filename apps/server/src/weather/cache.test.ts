import type { WeatherForecast } from '@munda/contracts';
import { describe, expect, it, vi } from 'vitest';
import { CachedWeatherProvider } from './cache.js';
import type { WeatherProvider } from './provider.js';

const forecast: WeatherForecast = {
  location: {
    label: 'Limbe, Malawi',
    latitude: -15.8064,
    longitude: 35.0435,
    timezone: 'Africa/Blantyre',
  },
  days: [],
  source: {
    provider: 'Open-Meteo',
    model: 'Best match',
    retrievedAt: '2026-09-01T06:00:00.000Z',
  },
};

describe('CachedWeatherProvider', () => {
  it('reuses a forecast for the same normalized location during its fresh lifetime', async () => {
    const upstream = { forecast: vi.fn(async () => forecast) } satisfies WeatherProvider;
    const cached = new CachedWeatherProvider(upstream, 30 * 60 * 1000);

    await cached.forecast({ location: ' Maone,  Limbe ' });
    await cached.forecast({ location: 'maone, limbe' });

    expect(upstream.forecast).toHaveBeenCalledOnce();
  });

  it('serves the last forecast temporarily when a refresh fails', async () => {
    let now = 0;
    const upstream = {
      forecast: vi.fn().mockResolvedValueOnce(forecast).mockRejectedValueOnce(new Error('offline')),
    } satisfies WeatherProvider;
    const cached = new CachedWeatherProvider(upstream, 100, 1_000, () => now);
    await cached.forecast({ location: 'Maone, Limbe' });
    now = 101;

    await expect(cached.forecast({ location: 'Maone, Limbe' })).resolves.toEqual(forecast);
    expect(upstream.forecast).toHaveBeenCalledTimes(2);
  });
});
