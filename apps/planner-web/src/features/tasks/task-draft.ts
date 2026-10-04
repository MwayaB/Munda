import type { Setup, TaskSeed } from '../../app/types.js';
import { instrumentFarmPlan } from '../plans/instrument-plan.js';

export type TaskFormDraft = {
  step: 1 | 2;
  title: string;
  place: string;
  subject: string;
  dueDate: string;
  instructionAudio: string;
  reportPromptAudio: string;
  photos: number;
  marker: boolean;
  performer: boolean;
  placement: 'existing' | 'new' | 'standalone';
  existingPlan: string;
  newPlan: string;
  newGoal: string;
};

export function createTaskDraft(setup: Setup, initial?: TaskSeed): TaskFormDraft {
  const crop = setup.crops.find((crop) => crop.name);
  return {
    step: 1,
    title: initial?.title ?? '',
    place: initial?.place ?? setup.places.filter(Boolean)[0] ?? '',
    subject: initial?.subject ?? (crop ? `Crop · ${crop.name}` : 'Farm generally'),
    dueDate: '',
    instructionAudio: '',
    reportPromptAudio: '',
    photos: initial?.photoCount ?? 2,
    marker: initial?.markerRequired ?? true,
    performer: initial?.performerRequired ?? true,
    placement: initial?.plan ? 'new' : 'existing',
    existingPlan: instrumentFarmPlan.title,
    newPlan: initial?.plan ?? '',
    newGoal: initial?.planGoal ?? '',
  };
}
