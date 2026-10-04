import type { WeatherForecast } from '@munda/contracts';
import type { Setup } from '../../app/types.js';

export function WeatherCard({
  setup,
  weather,
  error,
}: {
  setup: Setup;
  weather: WeatherForecast | null | undefined;
  error: string;
}) {
  const wettest = weather
    ? weather.days.reduce((highest, day) =>
        day.precipitationProbabilityPercent > highest.precipitationProbabilityPercent
          ? day
          : highest,
      )
    : null;
  const temperatureRange = weather
    ? `${Math.round(Math.min(...weather.days.map((day) => day.temperatureMinC)))}–${Math.round(
        Math.max(...weather.days.map((day) => day.temperatureMaxC)),
      )} °C`
    : '';
  return (
    <section className="weather-card" aria-label="Weather at the farm">
      <div className="weather-summary">
        <p className="eyebrow">Weather at the farm</p>
        {weather === undefined ? (
          <h2>Loading the farm outlook…</h2>
        ) : weather ? (
          <>
            <h2>
              {wettest && wettest.precipitationProbabilityPercent >= 40
                ? `Rain most likely ${formatWeatherDay(wettest.date)}`
                : 'No strong rain signal in the five-day outlook'}
            </h2>
            <p>
              {temperatureRange} ·{' '}
              {weather.days.reduce((sum, day) => sum + day.precipitationMm, 0).toFixed(1)} mm
              forecast
            </p>
            <small>
              {weather.location.label} · {weather.source.provider} · {weather.source.model} ·
              Updated{' '}
              {new Date(weather.source.retrievedAt).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              })}
            </small>
          </>
        ) : (
          <>
            <h2>{error || 'Add the farm location to see weather here'}</h2>
            <p>
              {error
                ? 'Check the saved village, district or GPS location and try again.'
                : 'Weather needs a village, district or GPS location from Farm setup.'}
            </p>
            <small>{setup.farm || 'Farm'} · Weather unavailable</small>
          </>
        )}
      </div>
      {weather && (
        <div className="weather-days">
          {weather.days.map((day) => (
            <div key={day.date}>
              <span>{formatWeatherDay(day.date)}</span>
              <b>{Math.round(day.temperatureMaxC)}°</b>
              <small>{day.condition}</small>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function formatWeatherDay(date: string) {
  return new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(
    new Date(`${date}T12:00:00`),
  );
}
