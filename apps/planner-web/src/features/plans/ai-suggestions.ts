import type { InstrumentKind } from './instrument-plan.js';
import type { SuggestedPlanTask } from '@munda/contracts';

export type FarmSuggestion = {
  id: string;
  goalStatement?: string;
  tasks?: SuggestedPlanTask[];
  planTitle: string;
  title: string;
  reason: string;
  trigger: string;
  instrumentKind: InstrumentKind | null;
  suggestedPlace: string;
  reportPrompt: string;
  provenance: string[];
};
