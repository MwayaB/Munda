import { z } from 'zod';

export const CertaintySchema = z.enum(['confirmed', 'approximate', 'unknown']);
export type Certainty = z.infer<typeof CertaintySchema>;

export const IdentifierTypeSchema = z.enum([
  'local_name',
  'short_code',
  'spoken_descriptor',
  'legacy_name',
]);

export const PlaceIdentifierSchema = z.object({
  id: z.string().uuid(),
  type: IdentifierTypeSchema,
  value: z.string().min(1),
  language: z.string().nullable(),
  isPrimary: z.boolean(),
  validFrom: z.string().datetime(),
  validTo: z.string().datetime().nullable(),
});

export const PlaceSchema = z.object({
  id: z.string().uuid(),
  parentPlaceId: z.string().uuid().nullable(),
  placeType: z.string().min(1),
  locationDescription: z.string().nullable(),
  latitude: z.number().min(-90).max(90).nullable(),
  longitude: z.number().min(-180).max(180).nullable(),
  validFrom: z.string().datetime(),
  validTo: z.string().datetime().nullable(),
  identifiers: z.array(PlaceIdentifierSchema),
});
export type Place = z.infer<typeof PlaceSchema>;

export const CropPresenceSchema = z.object({
  id: z.string().uuid(),
  placeId: z.string().uuid(),
  cropName: z.string().min(1),
  normalizedName: z.string().nullable(),
  varietyValue: z.string().nullable(),
  varietyState: CertaintySchema,
  stageValue: z.string().nullable(),
  plantingDate: z.string().date().nullable(),
  plantingDateState: CertaintySchema,
  validFrom: z.string().datetime(),
  validTo: z.string().datetime().nullable(),
});
export const LivestockPresenceSchema = z.object({
  id: z.string().uuid(),
  placeId: z.string().uuid(),
  livestockType: z.string().min(1),
  identifier: z.string().nullable(),
  count: z.number().int().nonnegative().nullable(),
  countState: CertaintySchema,
  validFrom: z.string().datetime(),
  validTo: z.string().datetime().nullable(),
});
export type LivestockPresence = z.infer<typeof LivestockPresenceSchema>;

export const ReadinessSchema = z.object({
  goalsReady: z.boolean(),
  operatorReady: z.boolean(),
  observationReady: z.boolean(),
  syncReady: z.boolean(),
  limitations: z.array(z.string()),
});

export const FarmProfileSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1),
  countryCode: z.string().length(2),
  locality: z.string().min(1),
  description: z.string().nullable(),
  plannerLanguage: z.string(),
  operatorLanguage: z.string(),
  plannerLabel: z.string().min(1),
  operatorLabel: z.string().min(1),
  version: z.number().int().positive(),
  createdAt: z.string().datetime(),
  places: z.array(PlaceSchema),
  crops: z.array(CropPresenceSchema),
  livestock: z.array(LivestockPresenceSchema).default([]),
  readiness: ReadinessSchema,
});
export type FarmProfile = z.infer<typeof FarmProfileSchema>;

export const CreateFarmSchema = z.object({
  name: z.string().trim().min(1).max(120),
  locality: z.string().trim().min(1).max(180),
  countryCode: z.string().trim().length(2).default('MW'),
  description: z.string().trim().max(1000).nullable().default(null),
  plannerLanguage: z.string().default('en'),
  operatorLanguage: z.string().default('ny'),
  plannerLabel: z.string().trim().min(1).max(120),
  operatorLabel: z.string().trim().min(1).max(120),
});
export type CreateFarmInput = z.infer<typeof CreateFarmSchema>;

export const PlannerLivestockGroupSchema = z.object({
  type: z.string().trim().max(120),
  identifier: z.string().trim().max(120).default(''),
  place: z.string().trim().max(120).default(''),
  count: z.number().int().nonnegative().nullable().default(null),
  countState: CertaintySchema.default('unknown'),
});

export const PlannerCropGroupSchema = z.object({
  name: z.string().trim().max(120),
  variety: z.string().trim().max(160).default(''),
  place: z.string().trim().max(120).default(''),
});

export const PlannerSetupInputSchema = z.object({
  planner: z.string().trim().min(1).max(120),
  operator: z.string().trim().min(1).max(120),
  operatorLanguage: z.string().trim().min(1).max(80),
  farm: z.string().trim().min(1).max(120),
  location: z.string().trim().min(1).max(180),
  useLocation: z.boolean().default(false),
  water: z
    .array(z.string().trim().max(80))
    .max(20)
    .transform((values) => values.filter(Boolean))
    .default([]),
  date: z.string().date(),
  crops: z
    .array(
      z
        .union([z.string().trim().max(120), PlannerCropGroupSchema])
        .transform((crop) =>
          typeof crop === 'string' ? { name: crop, variety: '', place: '' } : crop,
        ),
    )
    .max(100)
    .transform((values) => values.filter((crop) => crop.name))
    .default([]),
  livestock: z
    .array(PlannerLivestockGroupSchema)
    .max(100)
    .transform((groups) => groups.filter((group) => group.type))
    .default([]),
  goal: z.string().trim().max(1000).default(''),
  places: z
    .array(z.string().trim().max(120))
    .max(200)
    .transform((values) => values.filter(Boolean))
    .default([]),
});
export type PlannerSetupInput = z.infer<typeof PlannerSetupInputSchema>;

export const PlannerSetupRecordSchema = PlannerSetupInputSchema.extend({
  farmId: z.string().uuid(),
  version: z.number().int().positive(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type PlannerSetupRecord = z.infer<typeof PlannerSetupRecordSchema>;

export const AddPlaceSchema = z.object({
  expectedVersion: z.number().int().positive(),
  localName: z.string().trim().min(1).max(120),
  shortCode: z.string().trim().min(1).max(24).nullable().default(null),
  spokenDescriptor: z.string().trim().max(240).nullable().default(null),
  placeType: z.string().trim().min(1).max(80),
  parentPlaceId: z.string().uuid().nullable().default(null),
  locationDescription: z.string().trim().max(500).nullable().default(null),
  latitude: z.number().min(-90).max(90).nullable().default(null),
  longitude: z.number().min(-180).max(180).nullable().default(null),
});

export const AddCropSchema = z.object({
  expectedVersion: z.number().int().positive(),
  placeId: z.string().uuid(),
  cropName: z.string().trim().min(1).max(120),
  varietyValue: z.string().trim().max(120).nullable().default(null),
  varietyState: CertaintySchema.default('unknown'),
  stageValue: z.string().trim().max(120).nullable().default(null),
  plantingDate: z.string().date().nullable().default(null),
  plantingDateState: CertaintySchema.default('unknown'),
});
export const AddLivestockSchema = z.object({
  expectedVersion: z.number().int().positive(),
  placeId: z.string().uuid(),
  livestockType: z.string().trim().min(1).max(120),
  identifier: z.string().trim().max(120).nullable().default(null),
  count: z.number().int().nonnegative().nullable().default(null),
  countState: CertaintySchema.default('unknown'),
});
export type AddLivestockInput = z.infer<typeof AddLivestockSchema>;

export const CorrectionSchema = z.object({
  entityType: z.enum(['farm', 'place_identifier', 'crop_presence', 'livestock_presence']),
  entityId: z.string().uuid(),
  field: z.string().min(1),
  newValue: z.unknown(),
  reasonCode: z.enum([
    'approximate',
    'conditions_changed',
    'incorrect',
    'role_or_crop_changed',
    'other',
  ]),
  reasonNote: z.string().trim().max(500).nullable().default(null),
  expectedVersion: z.number().int().positive(),
});

export const AuditEventSchema = z.object({
  id: z.string().uuid(),
  farmId: z.string().uuid().nullable(),
  actorId: z.string().uuid().nullable(),
  eventType: z.string(),
  entityType: z.string().nullable(),
  entityId: z.string().uuid().nullable(),
  occurredAt: z.string().datetime(),
  metadata: z.record(z.unknown()),
});

export const ApiErrorSchema = z.object({
  error: z.string(),
  message: z.string(),
  details: z.unknown().optional(),
});

export type AddPlaceInput = z.infer<typeof AddPlaceSchema>;
export type AddCropInput = z.infer<typeof AddCropSchema>;
export type CorrectionInput = z.infer<typeof CorrectionSchema>;

/**
 * @deprecated Transitional operator-mobile assignment shape. The active planner/server task model
 * is PlannerTaskSchema. Kept in the export surface only until operator-mobile migrates; no server
 * route creates this shape.
 */
export const AssignedTaskSchema = z.object({
  id: z.string().uuid(),
  farmId: z.string().uuid(),
  templateId: z.string().uuid(),
  planId: z.string().uuid().nullable(),
  markerId: z.string().uuid().nullable(),
  title: z.string().min(1),
  decisionPurpose: z.string().min(1),
  placeId: z.string().uuid(),
  placeLabel: z.string().min(1),
  markerLabel: z.string().nullable(),
  intendedPerformerLabel: z.string().nullable(),
  instructionAudioUri: z.string().min(1),
  instructionRecordingId: z.string().uuid(),
  evidence: z.object({
    minimumPhotos: z.number().int().positive(),
    voiceRequired: z.literal(true),
    markerRequired: z.boolean(),
  }),
  assignedAt: z.string().datetime(),
  snapshotVersion: z.number().int().positive(),
});
export type AssignedTask = z.infer<typeof AssignedTaskSchema>;

export const InstrumentKindSchema = z.enum([
  'place-marker',
  'rain-gauge',
  'measuring-line',
  'observation-frame',
  'irrigation-kit',
  'root-zone-probe',
  'erosion-stake',
  'feed-measure',
  'water-flow-kit',
  'pig-growth-line',
]);

export const SubmissionTranscriptionSchema = z.object({
  id: z.string().uuid(),
  sourceAudioUri: z.string().min(1),
  sourceLanguage: z.string().min(1),
  outputLanguage: z.string().min(1),
  machineText: z.string().min(1),
  provider: z.string().min(1),
  model: z.string().min(1),
  transcribedBy: z.string().min(1).nullable().optional(),
  createdAt: z.string().datetime(),
  confirmedText: z.string().min(1).nullable(),
  confirmedBy: z.string().min(1).nullable(),
  confirmedAt: z.string().datetime().nullable(),
});
export type SubmissionTranscription = z.infer<typeof SubmissionTranscriptionSchema>;

export const PlannerTaskSchema = z.object({
  voiceTranscripts: z
    .object({
      instructions: SubmissionTranscriptionSchema.optional(),
      evidence: SubmissionTranscriptionSchema.optional(),
    })
    .optional(),
  decisionPurpose: z.string().min(1).nullable().optional(),
  id: z.string().uuid(),
  farmId: z.string().uuid(),
  planId: z.string().uuid().nullable(),
  planTitle: z.string().min(1).nullable(),
  title: z.string().min(1),
  subject: z.string().min(1),
  instrumentKind: InstrumentKindSchema.nullable().default(null),
  dueDate: z.string().date().nullable().default(null),
  placeId: z.string().uuid(),
  placeLabel: z.string().min(1),
  instructionAudioUri: z.string().min(1),
  instructionRecordingId: z.string().uuid(),
  reportPromptAudioUri: z.string().min(1),
  reportPromptRecordingId: z.string().uuid(),
  minimumPhotos: z.number().int().positive(),
  markerRequired: z.boolean(),
  performerRequired: z.boolean(),
  origin: z.enum(['manual', 'ai_suggested']).default('manual'),
  suggestionId: z.string().uuid().nullable().default(null),
  suggestionTaskId: z.string().min(1).max(80).nullable().optional(),
  provenance: z.array(z.string().min(1)).default([]),
  status: z.enum(['draft', 'waiting_for_sync', 'in_field', 'needs_review', 'completed']),
  createdAt: z.string().datetime(),
});
export type PlannerTask = z.infer<typeof PlannerTaskSchema>;

export const PlannerNoticeSchema = z.object({
  id: z.string().uuid(),
  farmId: z.string().uuid(),
  title: z.string().min(1),
  context: z.string(),
  audioUri: z.string().min(1),
  recordingId: z.string().uuid(),
  sharedAt: z.string().datetime(),
  delivery: z.enum(['waiting_for_sync', 'heard']),
});
export type PlannerNotice = z.infer<typeof PlannerNoticeSchema>;
export const CreatePlannerNoticeSchema = z.object({
  title: z.string().trim().min(1).max(180),
  context: z.string().trim().max(1000).default(''),
  audioUri: z.string().trim().min(1),
  recordingId: z.string().uuid(),
});

export const PlannerInsightUpdateSchema = z.object({
  title: z.string().min(1),
  context: z.string(),
  audioUri: z.string().min(1),
  recordingId: z.string().uuid(),
  sharedAt: z.string().datetime(),
  delivery: z.enum(['waiting_for_sync', 'heard']),
});
export const PlannerInsightSchema = z.object({
  id: z.string().uuid(),
  farmId: z.string().uuid(),
  title: z.string().min(1),
  summary: z.string().min(1),
  sourcePlanId: z.string().uuid(),
  contributingTaskIds: z.array(z.string().uuid()).min(1),
  contributingSubmissionIds: z.array(z.string().uuid()).min(1),
  sourcePlace: z.string().min(1),
  supportLabel: z.string().min(1),
  status: z.enum(['awaiting_validation', 'validated']),
  createdAt: z.string().datetime(),
  validatedAt: z.string().datetime().nullable(),
  operatorUpdate: PlannerInsightUpdateSchema.nullable(),
});
export type PlannerInsight = z.infer<typeof PlannerInsightSchema>;
export const CreatePlannerInsightSchema = z.object({
  planId: z.string().uuid(),
});
export const ConfirmSubmissionTranscriptionSchema = z.object({
  confirmedText: z.string().trim().min(1).max(10000),
  confirmedBy: z.string().trim().min(1).max(120),
});
export const CreateManualSubmissionTranscriptionSchema = z.object({
  transcriptText: z.string().trim().min(1).max(10000),
  transcribedBy: z.string().trim().min(1).max(120),
});
// Completing a review uses the same human attestation as confirming a transcript.
// Keep one validation shape so the two records cannot drift apart.
export const CompleteSubmissionReviewSchema = ConfirmSubmissionTranscriptionSchema;
export const SharePlannerInsightSchema = z.object({
  title: z.string().trim().min(1).max(180),
  context: z.string().trim().max(1000).default(''),
  audioUri: z.string().trim().min(1),
  recordingId: z.string().uuid(),
});
export const PlannerEvidenceRequestSchema = z.object({
  id: z.string().uuid(),
  farmId: z.string().uuid(),
  taskId: z.string().uuid().nullable(),
  submissionId: z.string().uuid().nullable().default(null),
  reason: z.string().min(1),
  guidanceAudioUri: z.string().min(1),
  recordingId: z.string().uuid(),
  requestedAt: z.string().datetime(),
  status: z.enum(['waiting_for_sync', 'in_field', 'fulfilled']),
});
export type PlannerEvidenceRequest = z.infer<typeof PlannerEvidenceRequestSchema>;
export const CreatePlannerEvidenceRequestSchema = z.object({
  reason: z.string().trim().min(1).max(180),
  guidanceAudioUri: z.string().trim().min(1),
  recordingId: z.string().uuid(),
});

export const SuggestedPlanTaskSchema = z.object({
  instrumentKind: InstrumentKindSchema.optional(),
  fabrication: z.string().optional(),
  use: z.string().optional(),
  sources: z.array(z.lazy(() => SourceSchema)).optional(),
  id: z.string().min(1).max(80),
  title: z.string().min(1).max(180),
  uncertainty: z.string().min(1).max(1000),
  reportPrompt: z.string().min(1).max(2500),
  trigger: z.string().min(1).max(500),
  suggestedPlace: z.string().min(1).max(120),
  dependsOn: z.array(z.string().min(1).max(80)).max(4).default([]),
  decision: z.enum(['undecided', 'accepted', 'dismissed']).default('undecided'),
  taskId: z.string().uuid().nullable().default(null),
});
export type SuggestedPlanTask = z.infer<typeof SuggestedPlanTaskSchema>;
export const PlannerSuggestionSchema = z.object({
  id: z.string().uuid(),
  farmId: z.string().uuid(),
  planTitle: z.string().min(1),
  goalStatement: z.string().min(1).max(1000).optional(),
  tasks: z.array(SuggestedPlanTaskSchema).min(1).max(12).optional(),
  title: z.string().min(1),
  reason: z.string().min(1),
  trigger: z.string().min(1),
  instrumentKind: InstrumentKindSchema.nullable(),
  suggestedPlace: z.string().min(1),
  reportPrompt: z.string().min(1),
  provenance: z.array(z.string().min(1)).min(1),
  status: z.enum(['awaiting_review', 'saved', 'dismissed']),
  createdAt: z.string().datetime(),
});
export type PlannerSuggestion = z.infer<typeof PlannerSuggestionSchema>;
export function hasUnpreparedSuggestionTasks(suggestion: PlannerSuggestion, tasks: PlannerTask[]) {
  if (suggestion.status === 'dismissed') return false;
  return suggestion.tasks
    ? suggestion.tasks.some((item) => item.decision !== 'dismissed' && !item.taskId)
    : !tasks.some((task) => task.suggestionId === suggestion.id);
}
export const PlannerSuggestionDecisionSchema = z.object({
  decision: z.enum(['saved', 'dismissed']),
});
export const SuggestedTaskDecisionSchema = z.object({
  decision: z.enum(['accepted', 'dismissed']),
});

export const CreatePlannerTaskSchema = z.object({
  title: z.string().trim().min(1).max(180),
  subject: z.string().trim().min(1).max(180),
  instrumentKind: InstrumentKindSchema.nullable().default(null),
  dueDate: z.string().date().nullable().default(null),
  placeLabel: z.string().trim().min(1).max(120),
  planTitle: z.string().trim().min(1).max(180).nullable().default(null),
  planGoal: z.string().trim().max(1000).nullable().default(null),
  instructionAudioUri: z.string().trim().min(1),
  instructionRecordingId: z.string().uuid(),
  reportPromptAudioUri: z.string().trim().min(1),
  reportPromptRecordingId: z.string().uuid(),
  minimumPhotos: z.number().int().positive(),
  markerRequired: z.boolean(),
  performerRequired: z.boolean(),
  origin: z.enum(['manual', 'ai_suggested']).default('manual'),
  suggestionId: z.string().uuid().nullable().default(null),
  suggestionTaskId: z.string().min(1).max(80).nullable().optional(),
  provenance: z.array(z.string().trim().min(1)).default([]),
});
export type CreatePlannerTaskInput = z.infer<typeof CreatePlannerTaskSchema>;

export const LocalSubmissionSchema = z
  .object({
    id: z.string().uuid(),
    kind: z.enum(['assigned', 'unplanned']),
    taskId: z.string().uuid().nullable(),
    assignmentSnapshot: z.union([AssignedTaskSchema, PlannerTaskSchema]).nullable(),
    farmId: z.string().uuid(),
    placeId: z.string().uuid(),
    placeLabel: z.string().min(1),
    markerId: z.string().uuid().nullable(),
    markerLabel: z.string().nullable(),
    operatorLabel: z.string().min(1),
    actualPerformer: z.string().min(1),
    media: z
      .array(
        z.object({
          id: z.string().uuid(),
          kind: z.enum(['photo', 'voice']),
          uri: z.string().min(1),
          capturedAt: z.string().datetime(),
          placeId: z.string().uuid(),
          markerLabel: z.string().nullable(),
        }),
      )
      .min(2),
    capturedAt: z.string().datetime(),
    transcription: SubmissionTranscriptionSchema.nullable().optional(),
    weatherSnapshotId: z.string().uuid().nullable().default(null).optional(),
    syncState: z.enum([
      'local_draft',
      'pending',
      'synchronising',
      'acknowledged',
      'needs_attention',
    ]),
  })
  .superRefine((submission, ctx) => {
    if (submission.kind === 'assigned' && (!submission.taskId || !submission.assignmentSnapshot))
      ctx.addIssue({
        code: 'custom',
        message: 'Assigned submissions require the approved assignment snapshot.',
      });
    if (submission.kind === 'unplanned' && (submission.taskId || submission.assignmentSnapshot))
      ctx.addIssue({ code: 'custom', message: 'Unplanned reports cannot claim an assignment.' });
    if (!submission.media.some((item) => item.kind === 'voice'))
      ctx.addIssue({ code: 'custom', message: 'A voice observation is required.' });
    if (!submission.media.some((item) => item.kind === 'photo'))
      ctx.addIssue({ code: 'custom', message: 'At least one evidence photo is required.' });
    if (submission.kind === 'assigned' && submission.assignmentSnapshot) {
      const requiredPhotos =
        'evidence' in submission.assignmentSnapshot
          ? submission.assignmentSnapshot.evidence.minimumPhotos
          : submission.assignmentSnapshot.minimumPhotos;
      const submittedPhotos = submission.media.filter((item) => item.kind === 'photo').length;
      if (submittedPhotos < requiredPhotos)
        ctx.addIssue({
          code: 'custom',
          message: `This assignment requires at least ${requiredPhotos} evidence photo(s).`,
        });
      const markerRequired =
        'evidence' in submission.assignmentSnapshot
          ? submission.assignmentSnapshot.evidence.markerRequired
          : submission.assignmentSnapshot.markerRequired;
      if (markerRequired && !submission.markerId)
        ctx.addIssue({ code: 'custom', message: 'This assignment requires marker provenance.' });
    }
  });
export type LocalSubmission = z.infer<typeof LocalSubmissionSchema>;

export const MarkerSchema = z.object({
  id: z.string().uuid(),
  farmId: z.string().uuid(),
  placeId: z.string().uuid(),
  label: z.string().min(1),
  recipe: z.string().min(1),
  expectedDurability: z.string().min(1),
  status: z.enum(['planned', 'installation_assigned', 'active', 'replaced', 'retired']),
  installedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
});
export type Marker = z.infer<typeof MarkerSchema>;
export const CreateMarkerSchema = z.object({
  placeId: z.string().uuid(),
  label: z.string().trim().min(1),
  recipe: z.string().trim().min(1),
  expectedDurability: z.string().trim().min(1),
});

export const PlanSchema = z.object({
  id: z.string().uuid(),
  farmId: z.string().uuid(),
  goalStatement: z.string().min(1),
  season: z.string().min(1),
  title: z.string().min(1),
  actions: z.array(z.string().min(1)).min(1),
  riskNote: z.string().nullable(),
  status: z.enum(['draft', 'approved', 'completed', 'superseded']),
  source: z.enum(['manual', 'ai_suggested']),
  provenance: z.array(z.string()),
  createdAt: z.string().datetime(),
  approvedAt: z.string().datetime().nullable(),
});
export type Plan = z.infer<typeof PlanSchema>;
export const CreatePlanSchema = z.object({
  goalStatement: z.string().trim().min(1),
  season: z.string().trim().min(1),
  title: z.string().trim().min(1),
  actions: z.array(z.string().trim().min(1)).min(1),
  riskNote: z.string().trim().nullable().default(null),
  source: z.enum(['manual', 'ai_suggested']).default('manual'),
  provenance: z.array(z.string()).default([]),
});

/** @deprecated Legacy assignment-template path; no active server route creates templates. */
export const TaskTemplateSchema = z.object({
  id: z.string().uuid(),
  farmId: z.string().uuid(),
  name: z.string().min(1),
  decisionPurpose: z.string().min(1),
  version: z.number().int().positive(),
  status: z.enum(['draft', 'approved', 'superseded', 'retired']),
  evidence: z.object({
    minimumPhotos: z.number().int().positive(),
    voiceRequired: z.literal(true),
    markerRequired: z.boolean(),
  }),
  provenance: z.array(z.string()),
  createdAt: z.string().datetime(),
});
export type TaskTemplate = z.infer<typeof TaskTemplateSchema>;
export const CreateTaskTemplateSchema = z.object({
  name: z.string().trim().min(1),
  decisionPurpose: z.string().trim().min(1),
  evidence: z.object({
    minimumPhotos: z.number().int().positive().default(1),
    voiceRequired: z.literal(true).default(true),
    markerRequired: z.boolean().default(false),
  }),
  provenance: z.array(z.string()).default([]),
});

/** @deprecated Legacy operator-mobile compatibility only; no active server route consumes it. */
export const CreateAssignmentSchema = z.object({
  templateId: z.string().uuid(),
  planId: z.string().uuid().nullable().default(null),
  placeId: z.string().uuid(),
  markerId: z.string().uuid().nullable().default(null),
  title: z.string().trim().min(1),
  intendedPerformerLabel: z.string().trim().nullable().default(null),
  instructionAudioUri: z.string().trim().min(1),
  instructionRecordingId: z.string().uuid(),
});

export const ReviewSchema = z.object({
  id: z.string().uuid(),
  farmId: z.string().uuid(),
  submissionId: z.string().uuid(),
  evidenceSufficient: z.boolean(),
  outcome: z.enum(['accepted', 'follow_up', 'rejected']),
  note: z.string().nullable(),
  shared: z.boolean(),
  feedbackAudioUri: z.string().min(1).nullable(),
  reviewedAt: z.string().datetime(),
});
export type Review = z.infer<typeof ReviewSchema>;
export const CreateReviewSchema = z
  .object({
    evidenceSufficient: z.boolean(),
    outcome: z.enum(['accepted', 'follow_up', 'rejected']),
    note: z.string().trim().nullable().default(null),
    shared: z.boolean().default(false),
    feedbackAudioUri: z.string().trim().min(1).nullable().default(null),
  })
  .superRefine((review, ctx) => {
    if (review.shared && !review.feedbackAudioUri)
      ctx.addIssue({
        code: 'custom',
        path: ['feedbackAudioUri'],
        message: 'Shared reviews require voice feedback.',
      });
  });
export const SourceSchema = z.object({
  id: z.string().uuid(),
  farmId: z.string().uuid(),
  title: z.string().min(1),
  url: z.string().url().nullable(),
  notes: z.string().min(1),
  capturedAt: z.string().datetime(),
});
export type Source = z.infer<typeof SourceSchema>;
export const CreateSourceSchema = z.object({
  title: z.string().trim().min(1),
  url: z.string().trim().url().nullable().default(null),
  notes: z.string().trim().min(1),
});

export const WeatherSnapshotSchema = z.object({
  id: z.string().uuid(),
  farmId: z.string().uuid(),
  provider: z.string().min(1),
  model: z.string().min(1),
  issueTime: z.string().datetime(),
  validFrom: z.string().date(),
  validTo: z.string().date(),
  retrievedAt: z.string().datetime(),
  forecast: z.unknown(),
});
export type WeatherSnapshot = z.infer<typeof WeatherSnapshotSchema>;

export const WorkStateSchema = z.object({
  sources: z.array(SourceSchema),
  markers: z.array(MarkerSchema),
  plans: z.array(PlanSchema),
  templates: z.array(TaskTemplateSchema),
  assignments: z.array(AssignedTaskSchema),
  plannerTasks: z.array(PlannerTaskSchema).default([]),
  plannerNotices: z.array(PlannerNoticeSchema).default([]),
  plannerInsights: z.array(PlannerInsightSchema).default([]),
  plannerEvidenceRequests: z.array(PlannerEvidenceRequestSchema).default([]),
  plannerSuggestions: z.array(PlannerSuggestionSchema).default([]),
  plannerSuggestionContextKey: z.string().nullable().default(null),
  submissions: z.array(LocalSubmissionSchema),
  reviews: z.array(ReviewSchema),
  weatherSnapshots: z.array(WeatherSnapshotSchema).default([]),
});
export type WorkState = z.infer<typeof WorkStateSchema>;

export const SyncCommandSchema = z.object({
  commandId: z.string().uuid(),
  commandType: z.enum([
    'submit_observation',
    'acknowledge_task',
    'hear_notice',
    'hear_insight',
    'acknowledge_evidence_request',
  ]),
  payload: z.record(z.unknown()),
  occurredAt: z.string().datetime(),
});
export type SyncCommand = z.infer<typeof SyncCommandSchema>;
export const SyncRequestSchema = z
  .object({
    protocolVersion: z.literal(1).default(1),
    deviceId: z.string().uuid().optional(),
    cursor: z.number().int().nonnegative().default(0),
    limit: z.number().int().min(1).max(200).default(100),
    commands: z.array(SyncCommandSchema).max(200).default([]),
    submissions: z.array(LocalSubmissionSchema).default([]),
    acknowledgedPlannerTaskIds: z.array(z.string().uuid()).default([]),
    heardPlannerNoticeIds: z.array(z.string().uuid()).default([]),
    heardPlannerInsightIds: z.array(z.string().uuid()).default([]),
    acknowledgedEvidenceRequestIds: z.array(z.string().uuid()).default([]),
  })
  .superRefine((request, ctx) => {
    request.submissions.forEach((submission, index) => {
      if (submission.transcription)
        ctx.addIssue({
          code: 'custom',
          path: ['submissions', index, 'transcription'],
          message: 'Transcription is server-controlled and cannot be supplied by a device.',
        });
    });
  });
export type SyncRequest = z.infer<typeof SyncRequestSchema>;

export const SyncChangeSchema = z.object({
  cursor: z.number().int().positive(),
  entityType: z.string().min(1),
  entityId: z.string().uuid(),
  operation: z.enum(['upsert', 'delete']),
  payload: z.unknown(),
  occurredAt: z.string().datetime(),
});
export const RejectedSyncCommandSchema = z.object({
  commandId: z.string().uuid(),
  error: z.string().min(1),
  message: z.string().min(1),
});

export const PlannerInsightDeliverySchema = z.object({
  insightId: z.string().uuid(),
  update: PlannerInsightUpdateSchema,
});
export type PlannerInsightDelivery = z.infer<typeof PlannerInsightDeliverySchema>;

export const SyncResponseSchema = z.object({
  protocolVersion: z.literal(1).default(1),
  processedCommandIds: z.array(z.string().uuid()).default([]),
  acknowledgedCommandIds: z.array(z.string().uuid()).default([]),
  rejectedOperations: z.array(RejectedSyncCommandSchema).default([]),
  changes: z.array(SyncChangeSchema).default([]),
  nextCursor: z.number().int().nonnegative().default(0),
  hasMore: z.boolean().default(false),
  acknowledged: z.array(z.string().uuid()),
  assignments: z.array(AssignedTaskSchema),
  plannerTasks: z.array(PlannerTaskSchema),
  plannerNotices: z.array(PlannerNoticeSchema),
  plannerInsightUpdates: z.array(PlannerInsightDeliverySchema),
  evidenceRequests: z.array(PlannerEvidenceRequestSchema),
  reviews: z.array(ReviewSchema),
  serverTime: z.string().datetime(),
});
export type SyncResponse = z.infer<typeof SyncResponseSchema>;

export const WeatherDaySchema = z.object({
  date: z.string().date(),
  temperatureMaxC: z.number(),
  temperatureMinC: z.number(),
  precipitationProbabilityPercent: z.number().min(0).max(100),
  precipitationMm: z.number().min(0),
  weatherCode: z.number().int(),
  condition: z.string().min(1),
});

export const WeatherForecastSchema = z.object({
  location: z.object({
    label: z.string().min(1),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    timezone: z.string().min(1),
    // Provider resolution provenance for named village/district fallback; absent on older snapshots.
    requestedLocation: z.string().trim().min(1).optional(),
    countryCode: z.string().length(2).optional(),
  }),
  days: z.array(WeatherDaySchema).length(5),
  source: z.object({
    provider: z.literal('Open-Meteo'),
    model: z.string().min(1),
    retrievedAt: z.string().datetime(),
  }),
});
export type WeatherForecast = z.infer<typeof WeatherForecastSchema>;
export { instrumentFarmPlan, instrumentFarmPlanFor, planProgress } from './instrument-plan.js';
export type {
  InstrumentKind,
  InstrumentStatus,
  InstrumentPlanItem,
  InstrumentObservation,
} from './instrument-plan.js';
