import { describe, expect, it } from 'vitest';
import { instrumentFarmPlanFor, planProgress } from '../../src/features/plans/instrument-plan.js';

describe('instrument farm projection', () => {
  it('counts only reviewed installed or active observations', () => {
    expect(
      planProgress([
        {
          id: '1',
          taskId: 'a',
          instrumentKind: 'rain-gauge',
          place: 'Lower field',
          status: 'installed',
          summary: 'Installed',
          occurredAt: '2026-08-30',
          recordedAt: '2026-08-30',
          reviewed: true,
        },
        {
          id: '2',
          taskId: 'b',
          instrumentKind: 'place-marker',
          place: 'Lower field',
          status: 'fabricated',
          summary: 'Made',
          occurredAt: '2026-08-30',
          recordedAt: '2026-08-30',
          reviewed: true,
        },
        {
          id: '3',
          taskId: 'c',
          instrumentKind: 'erosion-stake',
          place: 'Slope',
          status: 'active',
          summary: 'Added',
          occurredAt: '2026-08-30',
          recordedAt: '2026-08-30',
          reviewed: false,
        },
      ]),
    ).toBe(17);
  });

  it('uses piggery instruments instead of crop instruments for a pig-only farm', () => {
    const plan = instrumentFarmPlanFor({
      crops: [],
      livestock: [{ type: 'Pigs', identifier: 'Family piggery' }],
    });
    const kinds = plan.items.map((item) => item.kind);

    expect(kinds).toEqual([
      'place-marker',
      'rain-gauge',
      'feed-measure',
      'water-flow-kit',
      'pig-growth-line',
    ]);
    expect(plan.items.every((item) => Boolean(item.fabrication) && Boolean(item.use))).toBe(true);
  });

  it('does not add piggery instruments when pigs are absent', () => {
    const plan = instrumentFarmPlanFor({
      crops: [{ name: 'Maize', variety: '', place: '' }],
      livestock: [{ type: 'Goats', identifier: '' }],
    });

    expect(plan.items.some((item) => item.kind === 'water-flow-kit')).toBe(false);
  });
});
