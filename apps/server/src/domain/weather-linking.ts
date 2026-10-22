import {
  WeatherForecastSchema,
  type FarmProfile,
  type LocalSubmission,
  type PlannerTask,
  type WeatherForecast,
  type WeatherSnapshot,
} from '@munda/contracts';

import { normalizeLocationName, parseCoordinates } from '../weather/provider.js';

const normalize = (value: string) => normalizeLocationName(value).replace(/\s+/g, ' ');

/** Conservative identity check: exact known coordinates, otherwise all recorded locality parts.
 * No guessed radius, geocoding request, or geographic inference is made during review.
 */
export function forecastMatchesLocation(
  forecast: WeatherForecast,
  farm: Pick<FarmProfile, 'locality' | 'places'> & Partial<Pick<FarmProfile, 'countryCode'>>,
  placeId?: string,
) {
  const place = placeId ? farm.places.find((item) => item.id === placeId) : undefined;
  if (placeId && !place) return false;
  const location =
    place?.latitude != null && place.longitude != null
      ? { latitude: place.latitude, longitude: place.longitude }
      : parseCoordinates(farm.locality);
  if (location)
    return (
      forecast.location.latitude === location.latitude &&
      forecast.location.longitude === location.longitude
    );
  const requested = farm.locality.split(',').map(normalize).filter(Boolean);
  const resolved = forecast.location.label.split(',').map(normalize);
  if (requested.length > 0 && requested.every((part) => resolved.includes(part))) return true;
  // A provider may resolve an unmapped village to a recorded district. Accept that only when
  // the original query matches the saved locality and its country and selected name are verified.
  return Boolean(
    forecast.location.requestedLocation &&
    farm.countryCode &&
    normalize(forecast.location.requestedLocation) === normalize(farm.locality) &&
    forecast.location.countryCode === farm.countryCode &&
    resolved[0] &&
    requested.includes(resolved[0]) &&
    resolved[0] !== resolved.at(-1),
  );
}

// Explicit English terms plus the Chichewa rainfall term; this is not semantic classification.
const weatherTerms =
  /(?<![\p{L}\p{N}])(?:rain(?:s|ed|ing|fall)?|weather|storms?|temperature|wind(?:s|y)?|dry[\s-]+spell|soil[\s-]+moisture|water(?:ed|ing)?|irrigat(?:ion|e|ed|ing)|wilt(?:s|ed|ing)?|drought|mvula)(?![\p{L}\p{N}])/iu;

export function selectObservationWeather(
  submission: LocalSubmission,
  task: PlannerTask | undefined,
  snapshots: WeatherSnapshot[],
  farm: Pick<FarmProfile, 'id' | 'countryCode' | 'locality' | 'places'> | undefined,
) {
  if (!farm || farm.id !== submission.farmId) return null;
  const text = [task?.title, task?.subject, submission.transcription?.confirmedText]
    .filter(Boolean)
    .join(' ');
  if (task?.instrumentKind !== 'rain-gauge' && !weatherTerms.test(text)) return null;
  const capturedAt = Date.parse(submission.capturedAt);
  const eligible = snapshots.filter((snapshot) => {
    const retrievedAt = Date.parse(snapshot.retrievedAt);
    if (snapshot.farmId !== farm.id || !Number.isFinite(retrievedAt) || retrievedAt > capturedAt)
      return false;
    const parsed = WeatherForecastSchema.safeParse(snapshot.forecast);
    if (!parsed.success) return false;
    const forecast = parsed.data;
    if (
      forecast.source.provider !== snapshot.provider ||
      forecast.source.model !== snapshot.model ||
      Date.parse(forecast.source.retrievedAt) !== retrievedAt ||
      !forecastMatchesLocation(forecast, farm, submission.placeId)
    )
      return false;
    try {
      const date = new Intl.DateTimeFormat('en-CA', {
        timeZone: forecast.location.timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date(capturedAt));
      return (
        snapshot.validFrom <= date &&
        snapshot.validTo >= date &&
        forecast.days.some((day) => day.date === date)
      );
    } catch {
      return false;
    } // A malformed legacy timezone cannot prevent human review.
  });
  eligible.sort(
    (left, right) =>
      Date.parse(right.retrievedAt) - Date.parse(left.retrievedAt) ||
      left.id.localeCompare(right.id),
  );
  return eligible[0]?.id ?? null;
}
