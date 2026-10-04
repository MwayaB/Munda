import type { InstrumentKind } from '../features/plans/instrument-plan.js';
import type { SubmissionTranscription } from '@munda/contracts';

export type Tab = 'home' | 'tasks' | 'insights' | 'attention' | 'history';
export type Step = 'people' | 'farm' | 'crops' | 'season' | 'places' | 'finish';
export type LivestockGroup = {
  type: string;
  identifier: string;
  place: string;
  count: number | null;
  countState: 'confirmed' | 'approximate' | 'unknown';
};

export type CropGroup = {
  name: string;
  variety: string;
  place: string;
};

export type Setup = {
  planner: string;
  operator: string;
  operatorLanguage: string;
  farm: string;
  location: string;
  useLocation: boolean;
  water: string[];
  date: string;
  crops: CropGroup[];
  livestock: LivestockGroup[];
  goal: string;
  places: string[];
};

export type Task = {
  voiceTranscripts?: { instructions?: SubmissionTranscription; evidence?: SubmissionTranscription };
  id: string;
  title: string;
  place: string;
  status: 'draft' | 'waiting_for_sync' | 'in_field' | 'needs_review' | 'completed';
  plan?: string;
  planId?: string;
  planGoal?: string;
  subject?: string;
  instrumentKind?: InstrumentKind;
  dueDate?: string;
  instructionAudio?: string;
  reportPromptAudio?: string;
  photoCount?: number;
  markerRequired?: boolean;
  performerRequired?: boolean;
  reviewKind?: 'task_report' | 'operator_update';
  submissionId?: string;
  reportVoice?: string;
  evidencePhotos?: string[];
  actualPerformer?: string;
  reportCapturedAt?: string;
  transcription?: SubmissionTranscription;
  origin?: 'manual' | 'ai_suggested';
  suggestionId?: string;
  suggestionTaskId?: string;
  provenance?: string[];
};

/** A task proposal that becomes complete only after its required voice recordings are supplied. */
export type TaskSeed = { reportPrompt?: string } & Partial<
  Pick<
    Task,
    | 'title'
    | 'place'
    | 'subject'
    | 'plan'
    | 'planGoal'
    | 'instrumentKind'
    | 'photoCount'
    | 'markerRequired'
    | 'performerRequired'
    | 'origin'
    | 'suggestionId'
    | 'suggestionTaskId'
    | 'provenance'
  >
>;

export type FarmHistoryObservation = {
  id: string;
  submissionId: string;
  taskId?: string;
  kind: 'task_report' | 'operator_update';
  title: string;
  summary: string;
  place: string;
  actualPerformer: string;
  capturedAt: string;
  reviewedAt: string;
  photoUrls: string[];
  voiceUrl?: string;
};

export type OperatorInsightUpdate = {
  title: string;
  context: string;
  audio: string;
  sharedAt: string;
  delivery: 'waiting_for_sync' | 'heard';
};

export type Insight = {
  id: string;
  title: string;
  summary: string;
  sourcePlanId: string;
  contributingTaskIds: string[];
  contributingSubmissionIds: string[];
  sourcePlace: string;
  createdAt: string;
  validatedAt?: string;
  supportLabel: string;
  status: 'awaiting_validation' | 'validated';
  operatorUpdate?: OperatorInsightUpdate;
};

export type PlannerVoiceNotice = {
  id: string;
  title: string;
  context: string;
  audio: string;
  sharedAt: string;
  delivery: 'waiting_for_sync' | 'heard';
};
