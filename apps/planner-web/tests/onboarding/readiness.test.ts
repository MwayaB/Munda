import { describe, expect, it } from 'vitest';
import { getSetupReadiness } from '../../src/features/onboarding/readiness.js';

describe('farm setup readiness', () => {
  it.each([
    [
      { crops: [], livestock: [], goal: 'Establish maize', places: ['Lower field'] },
      'crop or livestock',
    ],
    [
      {
        crops: [{ name: 'Maize', variety: '', place: '' }],
        livestock: [],
        goal: '',
        places: ['Lower field'],
      },
      'season direction',
    ],
    [
      {
        crops: [{ name: 'Maize', variety: '', place: '' }],
        livestock: [],
        goal: 'Establish maize',
        places: [],
      },
      'place',
    ],
  ] as const)('is false when %s is missing', (setup, missing) => {
    expect(getSetupReadiness(setup)).toEqual({ ready: false, missing: [missing] });
  });

  it('is true when production, season direction and a place exist', () => {
    expect(
      getSetupReadiness({
        crops: [{ name: 'Maize', variety: '', place: '' }],
        livestock: [],
        goal: 'Establish maize',
        places: ['Lower field'],
      }),
    ).toEqual({ ready: true, missing: [] });
    expect(
      getSetupReadiness({
        crops: [],
        livestock: [{ type: 'Pigs', identifier: 'Family piggery' }],
        goal: 'Establish a piggery baseline',
        places: ['Pig pens'],
      }),
    ).toEqual({ ready: true, missing: [] });
  });

  it('treats whitespace-only values as missing', () => {
    expect(
      getSetupReadiness({
        crops: [{ name: ' ', variety: '', place: '' }],
        livestock: [],
        goal: ' ',
        places: [' '],
      }).ready,
    ).toBe(false);
  });
});
