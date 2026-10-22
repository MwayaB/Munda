import { WeatherForecastSchema, type WeatherForecast } from '@munda/contracts';

export type WeatherLocation =
  | { location: string; latitude?: never; longitude?: never }
  | { location?: string; latitude: number; longitude: number };

export interface WeatherProvider {
  forecast(input: WeatherLocation): Promise<WeatherForecast>;
}

export class WeatherLocationNotFoundError extends Error {}
export class WeatherProviderError extends Error {}

type Fetch = typeof fetch;
type GeocodingResult = {
  name: string;
  latitude: number;
  longitude: number;
  timezone?: string;
  admin1?: string;
  country?: string;
  country_code?: string;
};

type ForecastResponse = {
  timezone: string;
  daily: {
    time: string[];
    temperature_2m_max: number[];
    temperature_2m_min: number[];
    precipitation_probability_max: number[];
    precipitation_sum: number[];
    weather_code: number[];
  };
};

export class OpenMeteoWeatherProvider implements WeatherProvider {
  constructor(
    private readonly fetcher: Fetch = fetch,
    private readonly forecastUrl = process.env.MUNDA_WEATHER_FORECAST_URL ??
      'https://api.open-meteo.com/v1/forecast',
    private readonly geocodingUrl = process.env.MUNDA_WEATHER_GEOCODING_URL ??
      'https://geocoding-api.open-meteo.com/v1/search',
    private readonly model = process.env.MUNDA_WEATHER_MODEL ?? 'best_match',
    private readonly countryCode = process.env.MUNDA_WEATHER_COUNTRY_CODE ?? 'MW',
  ) {}

  async forecast(input: WeatherLocation): Promise<WeatherForecast> {
    const resolved = await this.resolveLocation(input);
    const url = new URL(this.forecastUrl);
    url.searchParams.set('latitude', String(resolved.latitude));
    url.searchParams.set('longitude', String(resolved.longitude));
    url.searchParams.set(
      'daily',
      [
        'weather_code',
        'temperature_2m_max',
        'temperature_2m_min',
        'precipitation_probability_max',
        'precipitation_sum',
      ].join(','),
    );
    url.searchParams.set('forecast_days', '5');
    url.searchParams.set('timezone', 'auto');
    if (this.model !== 'best_match') url.searchParams.set('models', this.model);

    const response = await this.fetchWithRetry(url, 'Weather provider');
    const payload = (await response.json()) as ForecastResponse;
    if (!payload.daily?.time?.length)
      throw new WeatherProviderError('Weather provider returned no daily forecast.');

    return WeatherForecastSchema.parse({
      location: {
        label: resolved.label,
        latitude: resolved.latitude,
        longitude: resolved.longitude,
        timezone: payload.timezone || resolved.timezone || 'Africa/Blantyre',
        ...(typeof input.location === 'string' ? { requestedLocation: input.location.trim() } : {}),
        ...('countryCode' in resolved ? { countryCode: resolved.countryCode } : {}),
      },
      days: payload.daily.time.slice(0, 5).map((date, index) => ({
        date,
        temperatureMaxC: payload.daily.temperature_2m_max[index],
        temperatureMinC: payload.daily.temperature_2m_min[index],
        precipitationProbabilityPercent: payload.daily.precipitation_probability_max[index] ?? 0,
        precipitationMm: payload.daily.precipitation_sum[index] ?? 0,
        weatherCode: payload.daily.weather_code[index] ?? 0,
        condition: weatherCondition(payload.daily.weather_code[index] ?? 0),
      })),
      source: {
        provider: 'Open-Meteo',
        model: this.model === 'best_match' ? 'Best match' : this.model,
        retrievedAt: new Date().toISOString(),
      },
    });
  }

  private async resolveLocation(input: WeatherLocation) {
    if (typeof input.latitude === 'number' && typeof input.longitude === 'number')
      return {
        label: input.location?.trim() || `${input.latitude}, ${input.longitude}`,
        latitude: input.latitude,
        longitude: input.longitude,
        timezone: undefined,
      };

    const coordinates = parseCoordinates(input.location);
    if (coordinates) return { label: input.location.trim(), ...coordinates, timezone: undefined };

    const searches = [
      input.location.trim(),
      ...input.location
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part.length >= 2),
    ].filter((search, index, all) => all.indexOf(search) === index);
    let match: GeocodingResult | undefined;
    for (const search of searches) {
      const results = await this.geocode(search);
      const requestedName = normalizeLocationName(search.split(',')[0] ?? search);
      match = results.find(
        (result) =>
          result.country_code === this.countryCode &&
          normalizeLocationName(result.name) === requestedName,
      );
      if (match) break;
    }
    if (!match)
      throw new WeatherLocationNotFoundError(`No weather location matched “${input.location}”.`);
    return {
      label: [match.name, match.admin1, match.country].filter(Boolean).join(', '),
      latitude: match.latitude,
      longitude: match.longitude,
      timezone: match.timezone,
      countryCode: match.country_code,
    };
  }

  private async geocode(search: string) {
    const url = new URL(this.geocodingUrl);
    url.searchParams.set('name', search);
    url.searchParams.set('count', '5');
    url.searchParams.set('language', 'en');
    url.searchParams.set('format', 'json');
    url.searchParams.set('countryCode', this.countryCode);
    const response = await this.fetchWithRetry(url, 'Weather geocoding');
    return ((await response.json()) as { results?: GeocodingResult[] }).results ?? [];
  }

  private async fetchWithRetry(url: URL, service: string) {
    let lastStatus: number | null = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const response = await this.fetcher(url);
        if (response.ok) return response;
        lastStatus = response.status;
        if (response.status < 500) break;
      } catch {
        // A single retry handles brief network interruption before the cache has a value.
      }
    }
    if (lastStatus !== null) throw new WeatherProviderError(`${service} returned ${lastStatus}.`);
    throw new WeatherProviderError(`${service} could not be reached.`);
  }
}

export function normalizeLocationName(value: string) {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLocaleLowerCase('en');
}

export function parseCoordinates(value: string) {
  const match = value
    .trim()
    .match(/^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/);
  if (!match) return null;
  const latitude = Number(match[1]);
  const longitude = Number(match[2]);
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
  return { latitude, longitude };
}

function weatherCondition(code: number) {
  if (code === 0) return 'Clear';
  if (code <= 3) return 'Cloudy';
  if (code === 45 || code === 48) return 'Fog';
  if (code <= 57) return 'Drizzle';
  if (code <= 67) return 'Rain';
  if (code <= 77) return 'Snow';
  if (code <= 82) return 'Rain showers';
  if (code <= 86) return 'Snow showers';
  return 'Thunderstorms';
}
