import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  FollowUpSuggestionContextSchema,
  InstrumentPlanSuggestionContextSchema,
  PlanCompletionInsightContextSchema,
} from './context.js';

describe('bounded AI context contracts', () => {
  it('rejects an instrument context that exceeds the bounded insight window', () => {
    expect(() =>
      InstrumentPlanSuggestionContextSchema.parse({
        requestKind: 'instrument_plan_suggestion',
        farm: { id: randomUUID(), version: 1, name: 'Farm', locality: 'Neno' },
        setupVersion: 1,
        currentDate: '2026-09-10',
        water: [],
        goal: '',
        crops: [],
        livestock: [],
        places: ['Lower field'],
        establishedInstruments: ['rain-gauge'],
        completedInstrumentTaskIds: [],
        validatedInsights: Array.from({ length: 11 }, () => ({
          id: randomUUID(),
          title: 'Insight',
          summary: 'Confirmed summary',
          sourcePlace: 'Lower field',
        })),
      }),
    ).toThrow();
  });

  it('requires a human-confirmed observation for follow-up context', () => {
    expect(() =>
      FollowUpSuggestionContextSchema.parse({
        requestKind: 'follow_up_suggestion',
        farm: { id: randomUUID(), version: 1, locality: 'Neno' },
        submissionId: randomUUID(),
        place: 'Lower field',
        confirmedObservation: '',
      }),
    ).toThrow();
  });

  it('requires confirmed evidence in a plan-completion package', () => {
    expect(() =>
      PlanCompletionInsightContextSchema.parse({
        requestKind: 'plan_completion_insight',
        farm: { id: randomUUID(), version: 1 },
        plan: {
          id: randomUUID(),
          title: 'Monitor crop establishment',
          goalStatement: 'Understand establishment',
          season: '2026/27',
        },
        evidence: [],
      }),
    ).toThrow();
  });
});
