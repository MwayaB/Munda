import type { WeatherForecast } from '@munda/contracts';
import type { WeatherLocation, WeatherProvider } from './provider.js';

type CacheEntry = {
  forecast: WeatherForecast;
  freshUntil: number;
  staleUntil: number;
};

export class CachedWeatherProvider implements WeatherProvider {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly pending = new Map<string, Promise<WeatherForecast>>();

  constructor(
    private readonly provider: WeatherProvider,
    private readonly freshForMs = 30 * 60 * 1000,
    private readonly staleForMs = 6 * 60 * 60 * 1000,
    private readonly now: () => number = Date.now,
  ) {}

  async forecast(input: WeatherLocation): Promise<WeatherForecast> {
    const key = weatherCacheKey(input);
    const cached = this.cache.get(key);
    const now = this.now();
    if (cached && cached.freshUntil > now) return cached.forecast;

    const pending = this.pending.get(key);
    if (pending) return pending;

    const request = this.provider
      .forecast(input)
      .then((forecast) => {
        const storedAt = this.now();
        this.cache.set(key, {
          forecast,
          freshUntil: storedAt + this.freshForMs,
          staleUntil: storedAt + this.staleForMs,
        });
        return forecast;
      })
      .catch((error: unknown) => {
        if (cached && cached.staleUntil > this.now()) return cached.forecast;
        throw error;
      })
      .finally(() => this.pending.delete(key));
    this.pending.set(key, request);
    return request;
  }
}

function weatherCacheKey(input: WeatherLocation) {
  if (typeof input.latitude === 'number' && typeof input.longitude === 'number') {
    return `coordinates:${input.latitude.toFixed(5)},${input.longitude.toFixed(5)}`;
  }
  return `location:${input.location.trim().toLocaleLowerCase('en').replace(/\s+/g, ' ')}`;
}
