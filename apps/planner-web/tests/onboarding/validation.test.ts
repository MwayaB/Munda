import { describe, expect, it } from 'vitest';
import type { Setup } from '../../src/app/types.js';
import {
  canContinueOnboarding,
  requiredSetupComplete,
} from '../../src/features/onboarding/validation.js';

const complete: Setup = {
  planner: 'Planner',
  operator: 'Operator',
  operatorLanguage: 'Chichewa',
  farm: 'Pilot farm',
  location: 'Farm district',
  useLocation: false,
  water: [],
  date: '2026-08-31',
  crops: [],
  livestock: [],
  goal: '',
  places: [],
};

describe('required onboarding steps', () => {
  it('requires both people before continuing', () => {
    expect(canContinueOnboarding('people', { ...complete, operator: ' ' })).toBe(false);
    expect(canContinueOnboarding('people', { ...complete, operatorLanguage: ' ' })).toBe(false);
    expect(canContinueOnboarding('people', complete)).toBe(true);
  });

  it('requires farm identity and a resolved location', () => {
    expect(canContinueOnboarding('farm', { ...complete, farm: '' })).toBe(false);
    expect(canContinueOnboarding('farm', { ...complete, location: '' })).toBe(false);
    expect(canContinueOnboarding('farm', { ...complete, location: '', useLocation: true })).toBe(
      false,
    );
  });

  it('reserves Continue for completed optional steps', () => {
    expect(canContinueOnboarding('crops', { ...complete, crops: [] })).toBe(false);
    expect(
      canContinueOnboarding('crops', {
        ...complete,
        crops: [{ name: 'Beans', variety: '', place: '' }],
      }),
    ).toBe(true);
    expect(
      canContinueOnboarding('crops', {
        ...complete,
        livestock: [{ type: 'Goats', identifier: '' }],
      }),
    ).toBe(true);
    expect(canContinueOnboarding('season', { ...complete, goal: '' })).toBe(false);
    expect(canContinueOnboarding('season', { ...complete, goal: 'Prepare for planting' })).toBe(
      true,
    );
    expect(canContinueOnboarding('places', { ...complete, places: [] })).toBe(false);
    expect(canContinueOnboarding('places', { ...complete, places: ['Lower field'] })).toBe(true);
  });

  it('prevents finishing when required setup is incomplete', () => {
    expect(requiredSetupComplete({ ...complete, planner: '' })).toBe(false);
    expect(canContinueOnboarding('finish', complete)).toBe(true);
  });
});
