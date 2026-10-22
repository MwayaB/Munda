import { describe, expect, it, vi } from 'vitest';
import { OpenMeteoWeatherProvider, WeatherProviderError } from './provider.js';

const daily = {
  time: ['2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04', '2026-09-05'],
  temperature_2m_max: [27, 26, 28, 29, 28],
  temperature_2m_min: [18, 17, 18, 19, 18],
  precipitation_probability_max: [20, 70, 40, 10, 5],
  precipitation_sum: [0, 8.2, 1.4, 0, 0],
  weather_code: [3, 61, 80, 1, 0],
};

describe('OpenMeteoWeatherProvider', () => {
  it('uses supplied coordinates without geocoding and normalizes five days', async () => {
    const requestedUrls: string[] = [];
    const fetcher = vi.fn(async (input: string | URL | Request) => {
      requestedUrls.push(String(input));
      return new Response(JSON.stringify({ timezone: 'Africa/Blantyre', daily }), { status: 200 });
    });
    const provider = new OpenMeteoWeatherProvider(fetcher as typeof fetch);
    const result = await provider.forecast({
      location: 'Pilot farm',
      latitude: -15.4,
      longitude: 34.65,
    });

    expect(fetcher).toHaveBeenCalledOnce();
    expect(requestedUrls[0]).toContain('latitude=-15.4');
    expect(result.days).toHaveLength(5);
    expect(result.days[1]).toMatchObject({ condition: 'Rain', precipitationMm: 8.2 });
  });

  it('resolves a Malawi place name before requesting its forecast', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            results: [
              {
                name: 'Neno',
                admin1: 'Southern Region',
                country: 'Malawi',
                country_code: 'MW',
                latitude: -15.4,
                longitude: 34.65,
                timezone: 'Africa/Blantyre',
              },
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ timezone: 'Africa/Blantyre', daily }), { status: 200 }),
      );
    const provider = new OpenMeteoWeatherProvider(fetcher as typeof fetch);
    const result = await provider.forecast({ location: 'Neno, Malawi' });

    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(result.location.label).toBe('Neno, Southern Region, Malawi');
  });

  it('falls back from a local place name to a mapped nearby locality', async () => {
    const requestedSearches: string[] = [];
    const fetcher = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      if (url.pathname === '/v1/forecast')
        return new Response(JSON.stringify({ timezone: 'Africa/Blantyre', daily }), {
          status: 200,
        });
      const search = url.searchParams.get('name') ?? '';
      requestedSearches.push(search);
      return new Response(
        JSON.stringify({
          results:
            search === 'Limbe'
              ? [
                  {
                    name: 'Limbe',
                    admin1: 'Southern Region',
                    country: 'Malawi',
                    country_code: 'MW',
                    latitude: -15.8064,
                    longitude: 35.0435,
                    timezone: 'Africa/Blantyre',
                  },
                ]
              : [],
        }),
        { status: 200 },
      );
    });
    const provider = new OpenMeteoWeatherProvider(fetcher as typeof fetch);
    const result = await provider.forecast({ location: 'Maone, Limbe' });

    expect(requestedSearches).toEqual(['Maone, Limbe', 'Maone', 'Limbe']);
    expect(result.location).toMatchObject({
      label: 'Limbe, Southern Region, Malawi',
      requestedLocation: 'Maone, Limbe',
      countryCode: 'MW',
    });
  });

  it('rejects a fuzzy prefix result before trying the next locality component', async () => {
    const requestedSearches: string[] = [];
    const fetcher = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      if (url.pathname === '/v1/forecast')
        return new Response(JSON.stringify({ timezone: 'Africa/Blantyre', daily }), {
          status: 200,
        });
      const search = url.searchParams.get('name') ?? '';
      requestedSearches.push(search);
      const result =
        search === 'Limbe'
          ? { name: 'Limbe', latitude: -15.8064, longitude: 35.0435 }
          : { name: 'Maonekera', latitude: -16.88333, longitude: 35.23333 };
      return new Response(
        JSON.stringify({
          results: [
            {
              ...result,
              admin1: 'Southern Region',
              country: 'Malawi',
              country_code: 'MW',
              timezone: 'Africa/Blantyre',
            },
          ],
        }),
        { status: 200 },
      );
    });
    const provider = new OpenMeteoWeatherProvider(fetcher as typeof fetch);
    const result = await provider.forecast({ location: 'Maone, Limbe' });

    expect(requestedSearches).toEqual(['Maone, Limbe', 'Maone', 'Limbe']);
    expect(result.location).toMatchObject({
      label: 'Limbe, Southern Region, Malawi',
      requestedLocation: 'Maone, Limbe',
      countryCode: 'MW',
    });
  });

  it('normalizes an upstream connection failure', async () => {
    const fetcher = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    const provider = new OpenMeteoWeatherProvider(fetcher as typeof fetch);

    await expect(provider.forecast({ location: 'Limbe' })).rejects.toBeInstanceOf(
      WeatherProviderError,
    );
  });

  it('retries one transient upstream failure before returning the forecast', async () => {
    const fetcher = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('temporary failure'))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ timezone: 'Africa/Blantyre', daily }), { status: 200 }),
      );
    const provider = new OpenMeteoWeatherProvider(fetcher as typeof fetch);

    await expect(
      provider.forecast({ location: 'Pilot farm', latitude: -15.4, longitude: 34.65 }),
    ).resolves.toMatchObject({ location: { latitude: -15.4, longitude: 34.65 } });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
