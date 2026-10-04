import { describe, expect, it, vi } from 'vitest';
import {
  formatGpsCoordinates,
  locateDevice,
  locationErrorMessage,
} from '../../src/features/onboarding/location.js';

describe('onboarding current location', () => {
  it('stores GPS coordinates in a stable format accepted by the weather backend', () => {
    expect(formatGpsCoordinates(-15.398051, 34.653429)).toBe('-15.398051, 34.653429');
  });

  it('gives actionable permission and timeout errors', () => {
    expect(locationErrorMessage({ code: 1 })).toContain('permission was denied');
    expect(locationErrorMessage({ code: 3 })).toContain('took too long');
  });

  it('retries a temporarily unavailable position with high accuracy', async () => {
    const getCurrentPosition = vi
      .fn()
      .mockImplementationOnce((_success: PositionCallback, error: PositionErrorCallback) =>
        error({ code: 2 } as never),
      )
      .mockImplementationOnce((success: PositionCallback) =>
        success({ coords: { latitude: -15.8, longitude: 35.04 } } as GeolocationPosition),
      );
    const onRetry = vi.fn();

    await expect(locateDevice({ getCurrentPosition }, onRetry)).resolves.toMatchObject({
      coords: { latitude: -15.8, longitude: 35.04 },
    });
    expect(onRetry).toHaveBeenCalledOnce();
    expect(getCurrentPosition.mock.calls[1]?.[2]).toMatchObject({
      enableHighAccuracy: true,
      maximumAge: 0,
    });
  });
});
