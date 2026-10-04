export function formatGpsCoordinates(latitude: number, longitude: number): string {
  return `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`;
}

export function locationErrorMessage(error: Pick<GeolocationPositionError, 'code'>): string {
  switch (error.code) {
    case 1: // PERMISSION_DENIED
      return 'Location permission was denied. Allow location access or enter the farm location manually.';
    case 2: // POSITION_UNAVAILABLE
      return 'The device could not determine its location. Try again outdoors or enter a village, district or GPS coordinates manually.';
    case 3: // TIMEOUT
      return 'Finding the current location took too long. Try again or enter it manually.';
    default:
      return 'The current location could not be added. Enter the farm location manually.';
  }
}

type GeolocationLike = Pick<Geolocation, 'getCurrentPosition'>;

export async function locateDevice(
  geolocation: GeolocationLike,
  onRetry?: () => void,
): Promise<GeolocationPosition> {
  try {
    // Fast attempt using cached or coarse location
    return await requestPosition(geolocation, {
      enableHighAccuracy: false,
      timeout: 10_000,
      maximumAge: 300_000,
    });
  } catch (error) {
    // Retry with high accuracy if location was unavailable (code 2) or timed out (code 3)
    if (!isPositionRecoverableError(error)) {
      throw error;
    }

    onRetry?.();

    return requestPosition(geolocation, {
      enableHighAccuracy: true,
      timeout: 20_000,
      maximumAge: 0,
    });
  }
}

function requestPosition(
  geolocation: GeolocationLike,
  options: PositionOptions,
): Promise<GeolocationPosition> {
  return new Promise<GeolocationPosition>((resolve, reject) =>
    geolocation.getCurrentPosition(resolve, reject, options),
  );
}

function isPositionRecoverableError(error: unknown): error is GeolocationPositionError {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code: unknown }).code;
    // Catch both POSITION_UNAVAILABLE (2) and TIMEOUT (3)
    return code === 2 || code === 3;
  }
  return false;
}
