import { z } from 'zod';
import {
  InstrumentKindSchema,
  type FarmProfile,
  type PlannerSetupRecord,
  type WorkState,
} from '@munda/contracts';

const boundedText = (maximum: number) => z.string().trim().min(1).max(maximum);

const farmReferenceSchema = z.object({
  id: z.string().uuid(),
  version: z.number().int().positive(),
  name: boundedText(120),
  locality: boundedText(180),
});

export const InstrumentPlanSuggestionContextSchema = z.object({
  requestKind: z.literal('instrument_plan_suggestion'),
  farm: farmReferenceSchema,
  setupVersion: z.number().int().positive(),
  currentDate: z.string().date(),
  water: z.array(boundedText(80)).max(20),
  goal: z.string().max(1_000),
  crops: z.array(z.object({ name: boundedText(120), variety: z.string().max(160) })).max(50),
  livestock: z.array(z.object({ type: boundedText(120), identifier: z.string().max(120) })).max(50),
  places: z.array(boundedText(120)).max(100),
  establishedInstruments: z.array(InstrumentKindSchema).max(20),
  completedInstrumentTaskIds: z.array(z.string().uuid()).max(50),
  validatedInsights: z
    .array(
      z.object({
        id: z.string().uuid(),
        title: boundedText(180),
        summary: boundedText(2_000),
        sourcePlace: boundedText(500),
      }),
    )
    .max(10),
});
export type InstrumentPlanSuggestionContext = z.infer<typeof InstrumentPlanSuggestionContextSchema>;

export const FollowUpSuggestionContextSchema = z.object({
  requestKind: z.literal('follow_up_suggestion'),
  farm: farmReferenceSchema.pick({ id: true, version: true, locality: true }),
  submissionId: z.string().uuid(),
  place: boundedText(120),
  confirmedObservation: boundedText(10_000),
  capturedAt: z.string().datetime().optional(),
  originatingTask: z
    .object({ id: z.string().uuid(), title: boundedText(180), subject: boundedText(180) })
    .nullable()
    .optional(),
  plan: z
    .object({ id: z.string().uuid(), title: boundedText(180), goalStatement: boundedText(1000) })
    .nullable()
    .optional(),
  recentEvidence: z
    .array(
      z.object({
        submissionId: z.string().uuid(),
        capturedAt: z.string().datetime(),
        confirmedText: boundedText(2000),
      }),
    )
    .max(5)
    .default([]),
  validatedInsights: z
    .array(z.object({ id: z.string().uuid(), summary: boundedText(1500) }))
    .max(3)
    .default([]),
  activeTasks: z
    .array(z.object({ id: z.string().uuid(), title: boundedText(180), status: boundedText(80) }))
    .max(5)
    .default([]),
  production: z.array(boundedText(180)).max(10).default([]),
});
export type FollowUpSuggestionContext = z.infer<typeof FollowUpSuggestionContextSchema>;

export const PlanCompletionInsightContextSchema = z.object({
  requestKind: z.literal('plan_completion_insight'),
  farm: farmReferenceSchema.pick({ id: true, version: true }),
  plan: z.object({
    id: z.string().uuid(),
    title: boundedText(180),
    goalStatement: boundedText(1_000),
    season: boundedText(180),
  }),
  evidence: z
    .array(
      z.object({
        submissionId: z.string().uuid(),
        taskId: z.string().uuid(),
        place: boundedText(120),
        confirmedText: boundedText(10_000),
      }),
    )
    .min(1)
    .max(50),
});
export type PlanCompletionInsightContext = z.infer<typeof PlanCompletionInsightContextSchema>;

export function buildInstrumentPlanSuggestionContext(
  profile: FarmProfile,
  state: WorkState,
  setup: PlannerSetupRecord,
) {
  const completed = state.plannerTasks
    .filter((task) => task.status === 'completed' && task.instrumentKind)
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
    .slice(0, 50);
  return InstrumentPlanSuggestionContextSchema.parse({
    requestKind: 'instrument_plan_suggestion',
    farm: {
      id: profile.id,
      version: profile.version,
      name: profile.name,
      locality: profile.locality,
    },
    setupVersion: setup.version,
    currentDate: setup.date,
    water: setup.water.slice(0, 20),
    goal: setup.goal,
    crops: setup.crops.slice(0, 50).map(({ name, variety }) => ({ name, variety })),
    livestock: setup.livestock.slice(0, 50).map(({ type, identifier }) => ({ type, identifier })),
    places: setup.places.slice(0, 100),
    establishedInstruments: [...new Set(completed.map((task) => task.instrumentKind!))],
    completedInstrumentTaskIds: completed.map((task) => task.id),
    validatedInsights: state.plannerInsights
      .filter((insight) => insight.status === 'validated')
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .slice(0, 10)
      .map(({ id, title, summary, sourcePlace }) => ({ id, title, summary, sourcePlace })),
  });
}

export function buildFollowUpSuggestionContext(
  profile: FarmProfile,
  submission: {
    id: string;
    placeLabel: string;
    capturedAt: string;
    transcription?: { confirmedText: string | null } | null;
  },
  related: Partial<
    Pick<
      FollowUpSuggestionContext,
      'originatingTask' | 'plan' | 'recentEvidence' | 'validatedInsights' | 'activeTasks'
    >
  > = {},
) {
  const confirmedObservation = submission.transcription?.confirmedText;
  if (!confirmedObservation) return null;
  return FollowUpSuggestionContextSchema.parse({
    requestKind: 'follow_up_suggestion',
    farm: { id: profile.id, version: profile.version, locality: profile.locality },
    submissionId: submission.id,
    place: submission.placeLabel,
    confirmedObservation,
    capturedAt: submission.capturedAt,
    production: [
      ...profile.crops.filter((crop) => !crop.validTo).map((crop) => crop.cropName),
      ...profile.livestock
        .filter((animal) => !animal.validTo)
        .map((animal) => animal.livestockType),
    ]
      .filter(Boolean)
      .slice(0, 10),
    ...related,
  });
}

export function buildPlanCompletionInsightContext(
  profile: FarmProfile,
  plan: WorkState['plans'][number],
  tasks: WorkState['plannerTasks'],
  submissions: WorkState['submissions'],
) {
  const taskIds = new Set(tasks.map((task) => task.id));
  const evidence = submissions
    .filter((submission) => submission.taskId && taskIds.has(submission.taskId))
    .sort((left, right) => left.capturedAt.localeCompare(right.capturedAt))
    .slice(-50)
    .map((submission) => ({
      submissionId: submission.id,
      taskId: submission.taskId!,
      place: submission.placeLabel,
      confirmedText: submission.transcription?.confirmedText,
    }));
  if (!evidence.length || evidence.some((item) => !item.confirmedText)) return null;
  return PlanCompletionInsightContextSchema.parse({
    requestKind: 'plan_completion_insight',
    farm: { id: profile.id, version: profile.version },
    plan: {
      id: plan.id,
      title: plan.title,
      goalStatement: plan.goalStatement,
      season: plan.season,
    },
    evidence,
  });
}
