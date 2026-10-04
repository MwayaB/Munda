import { describe, expect, it } from 'vitest';
import { localDateInputValue } from '../../src/features/onboarding/date.js';

describe('localDateInputValue', () => {
  it('formats the device-local calendar date for a date input', () => {
    const localDate = new Date(2026, 8, 1, 0, 30);

    expect(localDateInputValue(localDate)).toBe('2026-09-01');
  });
});
