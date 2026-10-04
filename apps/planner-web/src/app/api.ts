import { hasUnpreparedSuggestionTasks } from '@munda/contracts';
export async function plannerVoiceTranscript(
  farmId: string,
  taskId: string,
  kind: 'instructions' | 'evidence',
  text?: string,
) {
  const response = await fetch(
    `${apiBase}/farms/${farmId}/planner/tasks/${taskId}/voice/${kind}/transcript`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        text === undefined ? { action: 'generate' } : { action: 'confirm', text },
      ),
    },
  );
  if (!response.ok) throw await apiError(response, 'The transcript could not be saved.');
  return SubmissionTranscriptionSchema.parse(await response.json());
}
import {
  FarmProfileSchema,
  PlannerTaskSchema,
  PlannerNoticeSchema,
  PlannerInsightSchema,
  PlannerSuggestionSchema,
  PlannerSetupRecordSchema,
  SubmissionTranscriptionSchema,
  WorkStateSchema,
  type CreatePlannerTaskInput,
  type FarmProfile,
  type PlannerTask,
  type PlannerNotice,
  type PlannerInsight,
  type PlannerSetupInput,
  type PlannerSetupRecord,
  type LocalSubmission,
  type SubmissionTranscription,
  WeatherForecastSchema,
  type WeatherForecast,
} from '@munda/contracts';
import type {
  FarmHistoryObservation,
  Insight,
  OperatorInsightUpdate,
  PlannerVoiceNotice,
  Task,
} from './types.js';
import type { FarmSuggestion } from '../features/plans/ai-suggestions.js';

const apiBase = (import.meta.env.VITE_MUNDA_API_URL ?? 'http://localhost:4200/api').replace(
  /\/$/,
  '',
);

export class PlannerApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'PlannerApiError';
  }
}

export function observationExportUrl(farmId: string, submissionId: string) {
  return `${apiBase}/farms/${encodeURIComponent(farmId)}/submissions/${encodeURIComponent(submissionId)}/export.pdf`;
}

export async function getWeather(
  location: string,
  farmIdOrSignal?: string | AbortSignal,
  explicitSignal?: AbortSignal,
): Promise<WeatherForecast> {
  const farmId = typeof farmIdOrSignal === 'string' ? farmIdOrSignal : undefined;
  const signal = typeof farmIdOrSignal === 'string' ? explicitSignal : farmIdOrSignal;
  const url = new URL(`${apiBase}/weather`);
  url.searchParams.set('location', location);
  if (farmId) url.searchParams.set('farmId', farmId);
  const response = await fetch(url, { signal });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new Error(body?.message || 'The weather forecast is unavailable.');
  }
  return WeatherForecastSchema.parse(await response.json());
}

export async function getPlannerSetup(farmId: string): Promise<PlannerSetupRecord> {
  const response = await fetch(`${apiBase}/farms/${encodeURIComponent(farmId)}/setup`);
  if (!response.ok) throw await apiError(response, 'The saved farm setup could not be loaded.');
  return PlannerSetupRecordSchema.parse(await response.json());
}

export async function listPlannerFarms(): Promise<FarmProfile[]> {
  const response = await fetch(`${apiBase}/farms`);
  if (!response.ok) throw await apiError(response, 'Saved farms could not be found.');
  return FarmProfileSchema.array().parse(await response.json());
}

export async function savePlannerSetup(
  setup: PlannerSetupInput,
  current?: { farmId: string; version: number },
): Promise<PlannerSetupRecord> {
  const farmId = current?.farmId || (await createFarmForSetup(setup));
  const response = await fetch(`${apiBase}/farms/${encodeURIComponent(farmId)}/setup`, {
    method: 'PUT',
    headers: {
      'content-type': 'application/json',
      ...(current ? { 'if-match': `"${current.version}"` } : { 'if-none-match': '*' }),
    },
    body: JSON.stringify(setup),
  });
  if (!response.ok) throw await apiError(response, 'The farm setup could not be saved.');
  return PlannerSetupRecordSchema.parse(await response.json());
}

export async function getPlannerTasks(farmId: string): Promise<Task[]> {
  return (await getPlannerState(farmId)).tasks;
}

export async function getPlannerState(farmId: string): Promise<{
  tasks: Task[];
  notices: PlannerVoiceNotice[];
  insights: Insight[];
  farmHistory: FarmHistoryObservation[];
  suggestions: FarmSuggestion[];
}> {
  const response = await fetch(`${apiBase}/farms/${encodeURIComponent(farmId)}/work`);
  if (!response.ok) throw await apiError(response, 'Planner state could not be loaded.');
  const work = WorkStateSchema.parse(await response.json());
  return {
    suggestions: work.plannerSuggestions.filter((suggestion) =>
      hasUnpreparedSuggestionTasks(suggestion, work.plannerTasks),
    ),
    tasks: [
      ...work.plannerTasks.map((task) =>
        plannerTaskToTask(
          task,
          work.submissions.find((submission) => submission.taskId === task.id),
        ),
      ),
      ...work.submissions
        .filter(
          (submission) =>
            submission.kind === 'unplanned' &&
            !work.reviews.some((review) => review.submissionId === submission.id) &&
            !work.plannerEvidenceRequests.some(
              (request) => request.submissionId === submission.id && request.status !== 'fulfilled',
            ),
        )
        .map(unplannedSubmissionToTask),
    ],
    notices: work.plannerNotices.map(plannerNoticeToNotice),
    insights: work.plannerInsights.map(plannerInsightToInsight),
    farmHistory: work.reviews
      .filter((review) => review.outcome === 'accepted')
      .flatMap((review): FarmHistoryObservation[] => {
        const submission = work.submissions.find((item) => item.id === review.submissionId);
        if (!submission?.transcription?.confirmedText) return [];
        const task = submission.taskId
          ? work.plannerTasks.find((item) => item.id === submission.taskId)
          : undefined;
        const voice = submission.media.find((item) => item.kind === 'voice');
        return [
          {
            id: review.id,
            submissionId: submission.id,
            taskId: task?.id,
            kind: task ? 'task_report' : 'operator_update',
            title: task?.title || 'Operator update',
            summary: submission.transcription.confirmedText,
            place: submission.placeLabel,
            actualPerformer: submission.actualPerformer,
            capturedAt: submission.capturedAt,
            reviewedAt: review.reviewedAt,
            photoUrls: submission.media
              .filter((item) => item.kind === 'photo')
              .map((item) => absoluteMediaUri(item.uri)),
            voiceUrl: voice ? absoluteMediaUri(voice.uri) : undefined,
          },
        ];
      })
      .sort((left, right) => right.reviewedAt.localeCompare(left.reviewedAt)),
  };
}

export async function ensurePlannerSuggestions(farmId: string): Promise<FarmSuggestion[]> {
  const response = await fetch(`${apiBase}/farms/${farmId}/planner/suggestions/ensure`, {
    method: 'POST',
  });
  if (!response.ok) throw await apiError(response, 'AI suggestions could not be prepared.');
  return PlannerSuggestionSchema.array()
    .parse(await response.json())
    .map((suggestion) => ({
      tasks: suggestion.tasks,
      goalStatement: suggestion.goalStatement,
      id: suggestion.id,
      planTitle: suggestion.planTitle,
      title: suggestion.title,
      reason: suggestion.reason,
      trigger: suggestion.trigger,
      instrumentKind: suggestion.instrumentKind,
      suggestedPlace: suggestion.suggestedPlace,
      reportPrompt: suggestion.reportPrompt,
      provenance: suggestion.provenance,
    }));
}

export async function decidePlannerSuggestion(
  farmId: string,
  suggestionId: string,
  decision: 'saved' | 'dismissed',
) {
  const response = await fetch(
    `${apiBase}/farms/${farmId}/planner/suggestions/${suggestionId}/decision`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ decision }),
    },
  );
  if (!response.ok) throw await apiError(response, 'The suggestion decision could not be saved.');
  return PlannerSuggestionSchema.parse(await response.json());
}
export async function decideSuggestedTask(
  farmId: string,
  suggestionId: string,
  itemId: string,
  decision: 'accepted' | 'dismissed',
): Promise<FarmSuggestion> {
  const response = await fetch(
    `${apiBase}/farms/${farmId}/planner/suggestions/${suggestionId}/tasks/${encodeURIComponent(itemId)}/decision`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ decision }),
    },
  );
  if (!response.ok) throw await apiError(response, 'The task decision could not be saved.');
  return PlannerSuggestionSchema.parse(await response.json());
}

export async function createPlannerTask(
  farmId: string,
  task: Omit<Task, 'id' | 'status'>,
): Promise<Task> {
  const payload = await preparePlannerTaskInput(farmId, task);
  const response = await fetch(`${apiBase}/farms/${encodeURIComponent(farmId)}/planner/tasks`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw await apiError(response, 'The task could not be created.');
  return plannerTaskToTask(PlannerTaskSchema.parse(await response.json()));
}

export async function createPlannerTasks(
  farmId: string,
  tasks: Array<Omit<Task, 'id' | 'status'>>,
): Promise<Task[]> {
  const payload = await Promise.all(tasks.map((task) => preparePlannerTaskInput(farmId, task)));
  const response = await fetch(
    `${apiBase}/farms/${encodeURIComponent(farmId)}/planner/tasks/batch`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    },
  );
  if (!response.ok) throw await apiError(response, 'The plan tasks could not be created.');
  return PlannerTaskSchema.array()
    .parse(await response.json())
    .map((task) => plannerTaskToTask(task));
}

export async function approvePlannerTask(farmId: string, taskId: string): Promise<Task> {
  const response = await fetch(`${apiBase}/farms/${farmId}/planner/tasks/${taskId}/approve`, {
    method: 'POST',
  });
  if (!response.ok) throw await apiError(response, 'The AI-drafted task could not be approved.');
  return plannerTaskToTask(PlannerTaskSchema.parse(await response.json()));
}

async function preparePlannerTaskInput(
  farmId: string,
  task: Omit<Task, 'id' | 'status'>,
): Promise<CreatePlannerTaskInput> {
  if (!task.instructionAudio || !task.reportPromptAudio)
    throw new Error('Both task voice recordings are required.');
  const [instruction, reportPrompt] = await Promise.all([
    uploadRecording(farmId, task.instructionAudio),
    uploadRecording(farmId, task.reportPromptAudio),
  ]);
  return {
    title: task.title,
    subject: task.subject || 'Farm generally',
    instrumentKind: task.instrumentKind || null,
    dueDate: task.dueDate || null,
    placeLabel: task.place,
    planTitle: task.plan || null,
    planGoal: task.planGoal || null,
    instructionAudioUri: instruction.uri,
    instructionRecordingId: instruction.id,
    reportPromptAudioUri: reportPrompt.uri,
    reportPromptRecordingId: reportPrompt.id,
    minimumPhotos: task.photoCount || 1,
    markerRequired: task.markerRequired ?? false,
    performerRequired: task.performerRequired ?? true,
    origin: task.origin ?? 'manual',
    suggestionId: task.suggestionId ?? null,
    suggestionTaskId: task.suggestionTaskId ?? null,
    provenance: task.provenance ?? [],
  };
}

async function uploadRecording(farmId: string, dataUrl: string) {
  const recording = await fetch(dataUrl).then((response) => response.blob());
  const body = new FormData();
  body.append('file', recording, 'recording');
  const url = new URL(`${apiBase}/media`);
  url.searchParams.set('farmId', farmId);
  const response = await fetch(url, { method: 'POST', body });
  if (!response.ok) throw await apiError(response, 'The voice recording could not be uploaded.');
  return (await response.json()) as { id: string; uri: string };
}

export async function createPlannerNotice(
  farmId: string,
  notice: Pick<PlannerVoiceNotice, 'title' | 'context' | 'audio'>,
): Promise<PlannerVoiceNotice> {
  const recording = await uploadRecording(farmId, notice.audio);
  const response = await fetch(`${apiBase}/farms/${encodeURIComponent(farmId)}/planner/notices`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      title: notice.title,
      context: notice.context,
      audioUri: recording.uri,
      recordingId: recording.id,
    }),
  });
  if (!response.ok) throw await apiError(response, 'The update could not be shared.');
  return plannerNoticeToNotice(PlannerNoticeSchema.parse(await response.json()));
}

export async function completePlannerReview(
  farmId: string,
  submissionId: string,
  confirmedText: string,
  confirmedBy: string,
): Promise<{ insight?: Insight; task?: Task }> {
  const response = await fetch(
    `${apiBase}/farms/${farmId}/submissions/${submissionId}/complete-review`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ confirmedText, confirmedBy }),
    },
  );
  if (!response.ok) throw await apiError(response, 'The review could not be completed.');
  const body = (await response.json()) as { insight: unknown | null; task: unknown | null };
  return {
    insight: body.insight
      ? plannerInsightToInsight(PlannerInsightSchema.parse(body.insight))
      : undefined,
    task: body.task ? plannerTaskToTask(PlannerTaskSchema.parse(body.task)) : undefined,
  };
}

export async function transcribePlannerTaskReport(
  farmId: string,
  submissionId: string,
): Promise<SubmissionTranscription> {
  const response = await fetch(
    `${apiBase}/farms/${farmId}/submissions/${submissionId}/transcription`,
    {
      method: 'POST',
    },
  );
  if (!response.ok) throw await apiError(response, 'The operator report could not be transcribed.');
  return SubmissionTranscriptionSchema.parse(await response.json());
}

export async function confirmPlannerTaskTranscription(
  farmId: string,
  submissionId: string,
  confirmedText: string,
  confirmedBy: string,
): Promise<SubmissionTranscription> {
  const response = await fetch(
    `${apiBase}/farms/${farmId}/submissions/${submissionId}/transcription/confirm`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ confirmedText, confirmedBy }),
    },
  );
  if (!response.ok) throw await apiError(response, 'The corrected transcript could not be saved.');
  return SubmissionTranscriptionSchema.parse(await response.json());
}

export async function createManualPlannerTaskTranscription(
  farmId: string,
  submissionId: string,
  transcriptText: string,
  transcribedBy: string,
): Promise<SubmissionTranscription> {
  const response = await fetch(
    `${apiBase}/farms/${farmId}/submissions/${submissionId}/transcription/manual`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ transcriptText, transcribedBy }),
    },
  );
  if (!response.ok) throw await apiError(response, 'The manual transcript could not be saved.');
  return SubmissionTranscriptionSchema.parse(await response.json());
}

export async function validatePlannerInsight(farmId: string, insightId: string): Promise<Insight> {
  const response = await fetch(
    `${apiBase}/farms/${farmId}/planner/insights/${insightId}/validate`,
    {
      method: 'POST',
    },
  );
  if (!response.ok) throw await apiError(response, 'The insight could not be validated.');
  return plannerInsightToInsight(PlannerInsightSchema.parse(await response.json()));
}

export async function sharePlannerInsight(
  farmId: string,
  insightId: string,
  update: OperatorInsightUpdate,
): Promise<Insight> {
  const recording = await uploadRecording(farmId, update.audio);
  const response = await fetch(`${apiBase}/farms/${farmId}/planner/insights/${insightId}/share`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      title: update.title,
      context: update.context,
      audioUri: recording.uri,
      recordingId: recording.id,
    }),
  });
  if (!response.ok) throw await apiError(response, 'The insight update could not be shared.');
  return plannerInsightToInsight(PlannerInsightSchema.parse(await response.json()));
}

export async function requestPlannerEvidence(
  farmId: string,
  target: Pick<Task, 'id' | 'submissionId' | 'reviewKind'>,
  reason: string,
  guidanceAudio: string,
): Promise<Task | null> {
  const recording = await uploadRecording(farmId, guidanceAudio);
  const response = await fetch(
    target.reviewKind === 'operator_update' && target.submissionId
      ? `${apiBase}/farms/${farmId}/submissions/${target.submissionId}/evidence-requests`
      : `${apiBase}/farms/${farmId}/planner/tasks/${target.id}/evidence-requests`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        reason,
        guidanceAudioUri: recording.uri,
        recordingId: recording.id,
      }),
    },
  );
  if (!response.ok) throw await apiError(response, 'The evidence request could not be sent.');
  const body = (await response.json()) as { task: unknown };
  return body.task ? plannerTaskToTask(PlannerTaskSchema.parse(body.task)) : null;
}

function plannerTaskToTask(task: PlannerTask, submission?: LocalSubmission): Task {
  const voice = submission?.media.find((item) => item.kind === 'voice');
  return {
    voiceTranscripts: task.voiceTranscripts,
    id: task.id,
    title: task.title,
    place: task.placeLabel,
    status: task.status,
    plan: task.planTitle || undefined,
    planId: task.planId || undefined,
    subject: task.subject,
    instrumentKind: task.instrumentKind || undefined,
    dueDate: task.dueDate || undefined,
    instructionAudio: absoluteMediaUri(task.instructionAudioUri),
    reportPromptAudio: absoluteMediaUri(task.reportPromptAudioUri),
    photoCount: task.minimumPhotos,
    markerRequired: task.markerRequired,
    performerRequired: task.performerRequired,
    submissionId: submission?.id,
    reportVoice: voice ? absoluteMediaUri(voice.uri) : undefined,
    evidencePhotos: submission?.media
      .filter((item) => item.kind === 'photo')
      .map((item) => absoluteMediaUri(item.uri)),
    actualPerformer: submission?.actualPerformer,
    reportCapturedAt: submission?.capturedAt,
    transcription: submission?.transcription || undefined,
    origin: task.origin,
    suggestionId: task.suggestionId || undefined,
    suggestionTaskId: task.suggestionTaskId || undefined,
    provenance: task.provenance,
  };
}

function unplannedSubmissionToTask(submission: LocalSubmission): Task {
  const voice = submission.media.find((item) => item.kind === 'voice');
  return {
    id: submission.id,
    title: 'Unplanned operator update',
    place: submission.placeLabel,
    status: 'needs_review',
    reviewKind: 'operator_update',
    submissionId: submission.id,
    reportVoice: voice ? absoluteMediaUri(voice.uri) : undefined,
    evidencePhotos: submission.media
      .filter((item) => item.kind === 'photo')
      .map((item) => absoluteMediaUri(item.uri)),
    actualPerformer: submission.actualPerformer,
    reportCapturedAt: submission.capturedAt,
    transcription: submission.transcription || undefined,
  };
}

function plannerNoticeToNotice(notice: PlannerNotice): PlannerVoiceNotice {
  return {
    id: notice.id,
    title: notice.title,
    context: notice.context,
    audio: absoluteMediaUri(notice.audioUri),
    sharedAt: notice.sharedAt,
    delivery: notice.delivery,
  };
}

function plannerInsightToInsight(insight: PlannerInsight): Insight {
  return {
    id: insight.id,
    title: insight.title,
    summary: insight.summary,
    sourcePlanId: insight.sourcePlanId,
    contributingTaskIds: insight.contributingTaskIds,
    contributingSubmissionIds: insight.contributingSubmissionIds,
    sourcePlace: insight.sourcePlace,
    createdAt: insight.createdAt,
    validatedAt: insight.validatedAt || undefined,
    supportLabel: insight.supportLabel,
    status: insight.status,
    operatorUpdate: insight.operatorUpdate
      ? {
          title: insight.operatorUpdate.title,
          context: insight.operatorUpdate.context,
          audio: absoluteMediaUri(insight.operatorUpdate.audioUri),
          sharedAt: insight.operatorUpdate.sharedAt,
          delivery: insight.operatorUpdate.delivery,
        }
      : undefined,
  };
}

function absoluteMediaUri(uri: string) {
  if (/^https?:\/\//.test(uri) || uri.startsWith('data:')) return uri;
  const apiOrigin = new URL(apiBase).origin;
  return new URL(uri, apiOrigin).toString();
}

async function createFarmForSetup(setup: PlannerSetupInput) {
  const response = await fetch(`${apiBase}/farms`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: setup.farm,
      locality: setup.location,
      countryCode: 'MW',
      description: setup.goal || null,
      plannerLanguage: 'en',
      operatorLanguage: setup.operatorLanguage,
      plannerLabel: setup.planner,
      operatorLabel: setup.operator,
    }),
  });
  if (!response.ok) throw await apiError(response, 'The farm could not be created.');
  return FarmProfileSchema.parse(await response.json()).id;
}

async function apiError(response: Response, fallback: string) {
  const body = (await response.json().catch(() => null)) as { message?: string } | null;
  return new PlannerApiError(body?.message || fallback, response.status);
}
