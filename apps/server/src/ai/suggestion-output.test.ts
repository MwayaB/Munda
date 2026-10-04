import { describe, expect, it } from 'vitest';
import { followUpResponse } from './provider.js';

const task = {
  id: 'extent',
  title: 'Check symptom extent',
  uncertainty: 'How widespread are the symptoms?',
  reportPrompt: 'Describe affected and unaffected plants and photograph both.',
  trigger: 'At the next field visit',
  suggestedPlace: 'Lower field',
  dependsOn: [],
};
const response = (tasks: unknown[]) => ({
  suggestion: {
    planTitle: 'Understand reported leaf spotting',
    goalStatement: 'Establish extent and progression of reported spotting.',
    reason: 'Spotting was reported; its extent is unknown.',
    tasks,
  },
});

describe('suggested plan output validation', () => {
  it('accepts separate uncertainty-led tasks with ordered dependencies', () => {
    expect(
      followUpResponse.parse(
        response([task, { ...task, id: 'progression', dependsOn: ['extent'] }]),
      ).suggestion?.tasks,
    ).toHaveLength(2);
  });
  it('rejects duplicate identities, forward dependencies, and oversized plans', () => {
    expect(() => followUpResponse.parse(response([task, task]))).toThrow();
    expect(() => followUpResponse.parse(response([{ ...task, dependsOn: ['later'] }]))).toThrow();
    expect(() =>
      followUpResponse.parse(
        response(Array.from({ length: 6 }, (_, i) => ({ ...task, id: String(i) }))),
      ),
    ).toThrow();
  });
  it('allows a deliberate no-suggestion result but rejects an empty plan', () => {
    expect(followUpResponse.parse({ suggestion: null }).suggestion).toBeNull();
    expect(() => followUpResponse.parse(response([]))).toThrow();
  });
});
