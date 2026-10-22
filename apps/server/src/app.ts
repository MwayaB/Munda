import { hasUnpreparedSuggestionTasks, SubmissionTranscriptionSchema } from '@munda/contracts';
import Fastify from 'fastify';
import { ReviewSuggestions } from './ai/review-suggestions.js';
import { randomUUID } from 'node:crypto';
import cors from '@fastify/cors';
import {
  AddCropSchema,
  AddLivestockSchema,
  AddPlaceSchema,
  CorrectionSchema,
  ConfirmSubmissionTranscriptionSchema,
  CompleteSubmissionReviewSchema,
  CreateFarmSchema,
  CreateMarkerSchema,
  CreateManualSubmissionTranscriptionSchema,
  CreatePlanSchema,
  CreatePlannerTaskSchema,
  CreatePlannerNoticeSchema,
  CreatePlannerEvidenceRequestSchema,
  CreateSourceSchema,
  PlannerSuggestionDecisionSchema,
  SuggestedTaskDecisionSchema,
  PlannerSetupInputSchema,
  SharePlannerInsightSchema,
  SyncRequestSchema,
  type CreatePlannerTaskInput,
} from '@munda/contracts';
import {
  FarmNotFoundError,
  InvariantError,
  MemoryFarmRepository,
  VersionConflictError,
  type FarmRepository,
} from './domain/farm-repository.js';
import { NormalizedPostgresFarmRepository } from './domain/normalized-postgres-farm-repository.js';
import { WorkRepository } from './domain/work-repository.js';
import { generatePlanCompletionInsight, suggestInstrumentPlans } from './ai/provider.js';
import { FarmReadModels } from './domain/read-models.js';
import PDFDocument from 'pdfkit';
import multipart from '@fastify/multipart';
import { loadMedia, saveMedia } from './media-store.js';
import {
  OpenMeteoWeatherProvider,
  WeatherLocationNotFoundError,
  WeatherProviderError,
  type WeatherLocation,
  type WeatherProvider,
} from './weather/provider.js';
import { forecastMatchesLocation } from './domain/weather-linking.js';
import { CachedWeatherProvider } from './weather/cache.js';
import {
  MemoryPlannerSetupRepository,
  PostgresPlannerSetupRepository,
  type PlannerSetupRepository,
} from './domain/planner-setup-repository.js';
import { z } from 'zod';
import {
  defaultTranscriptionProvider,
  TranscriptionProviderUnavailableError,
  type TranscriptionProvider,
} from './transcription/provider.js';

const TestObservationSchema = z
  .object({
    placeId: z.string().uuid().optional(),
    placeLabel: z.string().trim().min(1).optional(),
    actualPerformer: z.string().trim().min(1).default('Test operator'),
    machineText: z.string().trim().min(1),
    capturedAt: z
      .string()
      .datetime()
      .default(() => new Date().toISOString()),
  })
  .refine((input) => input.placeId || input.placeLabel, {
    message: 'Provide placeId or placeLabel.',
    path: ['placeId'],
  });

const testVoiceDataUri =
  'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';
const testPhotoDataUri =
  'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600"%3E%3Crect width="800" height="600" fill="%23dfe7d3"/%3E%3Cpath d="M0 470 Q180 350 360 470 T800 440 V600 H0Z" fill="%237f985f"/%3E%3Ctext x="400" y="260" text-anchor="middle" font-family="sans-serif" font-size="34" fill="%2321271e"%3EMunda test observation%3C/text%3E%3C/svg%3E';

async function loadPdfImage(uri: string): Promise<Buffer | null> {
  const mediaId = uri.match(/\/api\/media\/([0-9a-f-]{36})$/i)?.[1];
  if (mediaId) {
    const media = await loadMedia(mediaId);
    return media && ['image/jpeg', 'image/png'].includes(media.mimeType) ? media.buffer : null;
  }
  const embedded = uri.match(/^data:image\/(png|jpeg);base64,(.+)$/i);
  return embedded ? Buffer.from(embedded[2]!, 'base64') : null;
}

function defaultRepository(): FarmRepository {
  const connection = process.env.DATABASE_URL ?? process.env.MUNDA_DATABASE_URL;
  return connection ? new NormalizedPostgresFarmRepository(connection) : new MemoryFarmRepository();
}
function defaultPlannerSetupRepository(): PlannerSetupRepository {
  const connection = process.env.DATABASE_URL ?? process.env.MUNDA_DATABASE_URL;
  return connection
    ? new PostgresPlannerSetupRepository(connection)
    : new MemoryPlannerSetupRepository();
}
function setupEtag(version: number) {
  return `"${version}"`;
}
function parseSetupEtag(value?: string) {
  if (!value) return null;
  const match = value.trim().match(/^(?:W\/)?"(\d+)"$/);
  return match ? Number(match[1]) : null;
}
function assertDeviceToken(deviceId: string | undefined, authorization: string | undefined) {
  const configured = process.env.MUNDA_DEVICE_TOKENS;
  if (!configured) return;
  if (!deviceId) throw new InvariantError('A registered deviceId is required');
  const tokens = new Map(
    configured
      .split(',')
      .map((entry) => entry.trim().split(':', 2) as [string, string])
      .filter(([id, token]) => Boolean(id && token)),
  );
  const supplied = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!supplied || tokens.get(deviceId) !== supplied)
    throw new InvariantError('The device token is not valid');
}
export function createApp(
  repository: FarmRepository = defaultRepository(),
  weather: WeatherProvider = new CachedWeatherProvider(
    new OpenMeteoWeatherProvider(),
    Number(process.env.MUNDA_WEATHER_CACHE_MINUTES ?? 30) * 60 * 1000,
    Number(process.env.MUNDA_WEATHER_STALE_HOURS ?? 6) * 60 * 60 * 1000,
  ),
  plannerSetups: PlannerSetupRepository = defaultPlannerSetupRepository(),
  transcription: TranscriptionProvider = defaultTranscriptionProvider(),
) {
  const app = Fastify({ logger: process.env.NODE_ENV !== 'test' });
  const work = new WorkRepository();
  const reads = new FarmReadModels(repository, plannerSetups, work);
  const reviewSuggestions = new ReviewSuggestions(work, reads);
  app.addHook('onClose', async () => reviewSuggestions.close());
  const recordFarmProjection = async (farm: Awaited<ReturnType<FarmRepository['get']>>) => {
    await work.recordFarmProjection(farm.id, {
      id: farm.id,
      name: farm.name,
      operatorLanguage: farm.operatorLanguage,
      version: farm.version,
      places: farm.places,
      crops: farm.crops,
      livestock: farm.livestock,
    });
    return farm;
  };
  app.register(cors, { origin: process.env.MUNDA_PUBLIC_ORIGIN ?? true });
  app.register(multipart, { limits: { fileSize: 25 * 1024 * 1024, files: 1 } });

  app.get('/api/health', async () => ({
    status: 'ok',
    storage:
      (process.env.DATABASE_URL ?? process.env.MUNDA_DATABASE_URL)
        ? 'postgresql'
        : 'memory-development',
    ai: process.env.MUNDA_AI_PROFILE ?? 'disabled',
    weather: 'open-meteo',
  }));
  app.get<{
    Querystring: { farmId?: string; location?: string; latitude?: string; longitude?: string };
  }>('/api/weather', async (request, reply) => {
    const { location, latitude, longitude } = request.query;
    let input: WeatherLocation;
    if (latitude !== undefined || longitude !== undefined) {
      input = {
        location: location?.trim() || undefined,
        latitude: z.coerce.number().min(-90).max(90).parse(latitude),
        longitude: z.coerce.number().min(-180).max(180).parse(longitude),
      };
    } else {
      input = { location: z.string().trim().min(2).max(180).parse(location) };
    }
    const forecast = await weather.forecast(input);
    if (request.query.farmId) {
      const farmId = z.string().uuid().parse(request.query.farmId);
      const farm = await repository.get(farmId);
      if (!forecastMatchesLocation(forecast, farm))
        throw new InvariantError('Weather location does not match the recorded farm locality.');
      await work.addWeatherSnapshot(farmId, forecast);
    }
    return reply
      .header('cache-control', 'private, max-age=900, stale-if-error=21600')
      .send(forecast);
  });
  app.post<{ Querystring: { farmId?: string } }>('/api/media', async (request, reply) => {
    const farmId = request.query.farmId ? z.string().uuid().parse(request.query.farmId) : undefined;
    if (farmId) await repository.get(farmId);
    const file = await request.file();
    if (!file)
      return reply
        .code(400)
        .send({ error: 'validation_error', message: 'One media file is required.' });
    const buffer = await file.toBuffer();
    return reply.code(201).send(await saveMedia(buffer, file.mimetype, farmId));
  });
  app.get<{ Params: { mediaId: string } }>('/api/media/:mediaId', async (request, reply) => {
    const media = await loadMedia(request.params.mediaId);
    if (!media) return reply.code(404).send({ error: 'not_found', message: 'Media not found' });
    return reply.type(media.mimeType).header('etag', media.sha256).send(media.buffer);
  });
  app.get('/api/farms', async () => repository.list());
  app.post('/api/farms', async (request, reply) => {
    const input = CreateFarmSchema.parse(request.body);
    return reply.code(201).send(await recordFarmProjection(await repository.create(input)));
  });
  app.get<{ Params: { farmId: string } }>('/api/farms/:farmId', async (request) =>
    repository.get(request.params.farmId),
  );
  app.get<{ Params: { farmId: string } }>('/api/farms/:farmId/setup', async (request, reply) => {
    const farmId = z.string().uuid().parse(request.params.farmId);
    await repository.get(farmId);
    const setup = await plannerSetups.get(farmId);
    return reply.header('etag', setupEtag(setup.version)).send(setup);
  });
  app.put<{
    Params: { farmId: string };
    Headers: { 'if-match'?: string; 'if-none-match'?: string };
  }>('/api/farms/:farmId/setup', async (request, reply) => {
    const farmId = z.string().uuid().parse(request.params.farmId);
    await repository.get(farmId);
    const input = PlannerSetupInputSchema.parse(request.body);
    let setup;
    if (request.headers['if-none-match'] === '*') {
      setup = await plannerSetups.create(farmId, input);
      reply.code(201);
    } else {
      const expectedVersion = parseSetupEtag(request.headers['if-match']);
      if (expectedVersion === null)
        return reply.code(428).send({
          error: 'precondition_required',
          message: 'If-Match with the current setup version is required.',
        });
      setup = await plannerSetups.replace(farmId, input, expectedVersion);
    }
    await recordFarmProjection(await repository.reconcileSetup(farmId, input, farmId));
    return reply.header('etag', setupEtag(setup.version)).send(setup);
  });
  app.get<{ Params: { farmId: string } }>('/api/farms/:farmId/audit', async (request) =>
    repository.audit(request.params.farmId),
  );
  app.get<{ Params: { farmId: string } }>('/api/farms/:farmId/corrections', async (request) =>
    repository.corrections(request.params.farmId),
  );
  app.post<{ Params: { farmId: string }; Headers: { 'x-munda-actor'?: string } }>(
    '/api/farms/:farmId/places',
    async (request, reply) => {
      const actor = request.headers['x-munda-actor'] ?? request.params.farmId;
      return reply
        .code(201)
        .send(
          await recordFarmProjection(
            await repository.addPlace(
              request.params.farmId,
              AddPlaceSchema.parse(request.body),
              actor,
            ),
          ),
        );
    },
  );
  app.post<{ Params: { farmId: string }; Headers: { 'x-munda-actor'?: string } }>(
    '/api/farms/:farmId/livestock',
    async (request, reply) => {
      const actor = request.headers['x-munda-actor'] ?? request.params.farmId;
      return reply
        .code(201)
        .send(
          await recordFarmProjection(
            await repository.addLivestock(
              request.params.farmId,
              AddLivestockSchema.parse(request.body),
              actor,
            ),
          ),
        );
    },
  );
  app.post<{ Params: { farmId: string }; Headers: { 'x-munda-actor'?: string } }>(
    '/api/farms/:farmId/crops',
    async (request, reply) => {
      const actor = request.headers['x-munda-actor'] ?? request.params.farmId;
      return reply
        .code(201)
        .send(
          await recordFarmProjection(
            await repository.addCrop(
              request.params.farmId,
              AddCropSchema.parse(request.body),
              actor,
            ),
          ),
        );
    },
  );
  app.post<{ Params: { farmId: string }; Headers: { 'x-munda-actor'?: string } }>(
    '/api/farms/:farmId/corrections',
    async (request) => {
      const actor = request.headers['x-munda-actor'] ?? request.params.farmId;
      return recordFarmProjection(
        await repository.correct(
          request.params.farmId,
          CorrectionSchema.parse(request.body),
          actor,
        ),
      );
    },
  );
  app.get<{ Params: { farmId: string } }>('/api/farms/:farmId/work', async (request) =>
    work.get(request.params.farmId),
  );
  app.get<{ Params: { farmId: string } }>('/api/farms/:farmId/review-queue', async (request) => {
    const farmId = z.string().uuid().parse(request.params.farmId);
    await repository.get(farmId);
    return reads.reviewQueue(farmId);
  });
  const plannerTranscript = async (request: {
    params: { farmId: string; taskId: string; kind: string };
    body: unknown;
  }) => {
    const farmId = z.string().uuid().parse(request.params.farmId);
    const kind = z.enum(['instructions', 'evidence']).parse(request.params.kind);
    const input = z
      .object({
        action: z.enum(['generate', 'confirm']),
        text: z.string().trim().min(1).max(10000).optional(),
      })
      .parse(request.body);
    const farm = await repository.get(farmId);
    const state = await work.get(farmId);
    const task = state.plannerTasks.find((item) => item.id === request.params.taskId);
    if (!task) throw new InvariantError('Task not found');
    const existing = task.voiceTranscripts?.[kind];
    if (input.action === 'generate' && existing) return existing;
    const audio = kind === 'instructions' ? task.instructionAudioUri : task.reportPromptAudioUri;
    if (input.action === 'confirm' && !input.text)
      throw new InvariantError('Transcript text is required');
    const result =
      input.action === 'generate'
        ? await transcription.transcribe({
            audioUri: audio,
            sourceLanguage: farm.operatorLanguage,
            outputLanguage: farm.plannerLanguage,
          })
        : null;
    return work.savePlannerVoiceTranscript(
      farmId,
      task.id,
      kind,
      SubmissionTranscriptionSchema.parse({
        id: existing?.id ?? randomUUID(),
        sourceAudioUri: audio,
        sourceLanguage: farm.operatorLanguage,
        outputLanguage: existing?.outputLanguage ?? result?.outputLanguage ?? farm.plannerLanguage,
        machineText: existing?.machineText ?? result?.text ?? input.text,
        provider: existing?.provider ?? result?.provider ?? 'human-planner',
        model: existing?.model ?? result?.model ?? 'manual',
        createdAt: existing?.createdAt ?? new Date().toISOString(),
        confirmedText: input.action === 'confirm' ? input.text : null,
        confirmedBy: input.action === 'confirm' ? farm.plannerLabel : null,
        transcribedBy: !existing && !result ? farm.plannerLabel : existing?.transcribedBy,
        confirmedAt: input.action === 'confirm' ? new Date().toISOString() : null,
      }),
    );
  };
  const pendingTranscripts = new Map<string, ReturnType<typeof plannerTranscript>>();
  const generatePlannerTranscript = (request: Parameters<typeof plannerTranscript>[0]) => {
    if ((request.body as { action?: string })?.action !== 'generate')
      return plannerTranscript(request);
    const key = `${request.params.farmId}:${request.params.taskId}:${request.params.kind}`;
    const existing = pendingTranscripts.get(key);
    if (existing) return existing;
    const pending = plannerTranscript(request).finally(() => pendingTranscripts.delete(key));
    pendingTranscripts.set(key, pending);
    return pending;
  };
  app.post<{ Params: { farmId: string; taskId: string; kind: string } }>(
    '/api/farms/:farmId/planner/tasks/:taskId/voice/:kind/transcript',
    generatePlannerTranscript,
  );
  let transcriptQueue = Promise.resolve();
  const queuePlannerTranscripts = (farmId: string, taskId: string) => {
    transcriptQueue = transcriptQueue.then(async () => {
      for (const kind of ['instructions', 'evidence']) {
        try {
          await generatePlannerTranscript({
            params: { farmId, taskId, kind },
            body: { action: 'generate' },
          });
        } catch (error) {
          app.log.warn(
            { taskId, kind, error },
            'Planner transcription unavailable; task delivery is unaffected',
          );
        }
      }
    });
  };
  app.addHook('onClose', async () => {
    await transcriptQueue;
  });
  const preparePlannerTask = async (farmId: string, input: CreatePlannerTaskInput) => {
    const state = await work.get(farmId);
    if (input.origin === 'ai_suggested') {
      const suggestion = state.plannerSuggestions.find(
        (candidate) => candidate.id === input.suggestionId && candidate.status !== 'dismissed',
      );
      if (!suggestion)
        throw new InvariantError('AI task drafting requires an available suggestion');
      if (JSON.stringify(input.provenance) !== JSON.stringify(suggestion.provenance))
        throw new InvariantError('AI task provenance must match the saved suggestion');
    }
    let farm = await repository.get(farmId);
    let place = farm.places.find((candidate) =>
      candidate.identifiers.some(
        (identifier) =>
          identifier.type === 'local_name' &&
          !identifier.validTo &&
          identifier.value.localeCompare(input.placeLabel, undefined, {
            sensitivity: 'accent',
          }) === 0,
      ),
    );
    if (!place) {
      farm = await recordFarmProjection(
        await repository.addPlace(
          farmId,
          AddPlaceSchema.parse({
            expectedVersion: farm.version,
            localName: input.placeLabel,
            placeType: 'farm_place',
          }),
          farmId,
        ),
      );
      place = farm.places.at(-1);
    }
    if (!place) throw new InvariantError('The task place could not be created.');

    let plan =
      input.origin !== 'ai_suggested' && input.planTitle
        ? state.plans.find(
            (candidate) =>
              (candidate.status === 'approved' || candidate.status === 'draft') &&
              candidate.title.localeCompare(input.planTitle!, undefined, {
                sensitivity: 'accent',
              }) === 0,
          )
        : undefined;
    if (input.origin !== 'ai_suggested' && input.planTitle && !plan)
      plan = await work.addPlan(farmId, {
        goalStatement: input.planGoal || input.planTitle,
        season: 'Current planning period',
        title: input.planTitle,
        actions: [input.title],
        riskNote: null,
        source: input.origin,
        provenance: ['planner-task-creation'],
      });
    else if (plan && !plan.actions.includes(input.title))
      plan = await work.addPlanAction(farmId, plan.id, input.title);
    return {
      planId: plan?.id ?? null,
      planTitle: plan?.title ?? null,
      title: input.title,
      subject: input.subject,
      instrumentKind: input.instrumentKind,
      dueDate: input.dueDate,
      placeId: place.id,
      placeLabel: input.placeLabel,
      instructionAudioUri: input.instructionAudioUri,
      instructionRecordingId: input.instructionRecordingId,
      reportPromptAudioUri: input.reportPromptAudioUri,
      reportPromptRecordingId: input.reportPromptRecordingId,
      minimumPhotos: input.minimumPhotos,
      markerRequired: input.markerRequired,
      performerRequired: input.performerRequired,
      origin: input.origin,
      suggestionId: input.suggestionId,
      suggestionTaskId: input.suggestionTaskId ?? null,
      provenance: input.provenance,
    };
  };
  app.post<{ Params: { farmId: string } }>(
    '/api/farms/:farmId/planner/tasks',
    async (request, reply) => {
      const farmId = z.string().uuid().parse(request.params.farmId);
      const input = CreatePlannerTaskSchema.parse(request.body);
      const task = await work.addPlannerTask(farmId, await preparePlannerTask(farmId, input));
      if (task) queuePlannerTranscripts(farmId, task.id);
      return reply.code(201).send(task);
    },
  );
  app.post<{ Params: { farmId: string; taskId: string } }>(
    '/api/farms/:farmId/planner/tasks/:taskId/approve',
    async (request) =>
      work.approvePlannerTask(
        z.string().uuid().parse(request.params.farmId),
        z.string().uuid().parse(request.params.taskId),
      ),
  );
  app.post<{ Params: { farmId: string; submissionId: string } }>(
    '/api/farms/:farmId/submissions/:submissionId/evidence-requests',
    async (request, reply) =>
      reply
        .code(201)
        .send(
          await work.requestPlannerEvidenceForSubmission(
            z.string().uuid().parse(request.params.farmId),
            z.string().uuid().parse(request.params.submissionId),
            CreatePlannerEvidenceRequestSchema.parse(request.body),
          ),
        ),
  );
  app.post<{ Params: { farmId: string; taskId: string } }>(
    '/api/farms/:farmId/planner/tasks/:taskId/transcription',
    async (request, reply) => {
      const farmId = z.string().uuid().parse(request.params.farmId);
      const taskId = z.string().uuid().parse(request.params.taskId);
      const report = await work.reportForPlannerTask(farmId, taskId);
      if (!report)
        return reply.code(409).send({
          error: 'report_not_received',
          message: 'No report has been received for this task.',
        });
      if (report.transcription) return report.transcription;
      const voice = report.media.find((item) => item.kind === 'voice');
      if (!voice)
        return reply.code(422).send({
          error: 'voice_evidence_missing',
          message: 'The task report has no voice evidence.',
        });
      const farm = await repository.get(farmId);
      const result = await transcription.transcribe({
        audioUri: voice.uri,
        sourceLanguage: farm.operatorLanguage,
        outputLanguage: farm.plannerLanguage,
      });
      return reply.code(201).send(
        await work.recordSubmissionTranscription(farmId, report.id, {
          sourceAudioUri: voice.uri,
          sourceLanguage: farm.operatorLanguage,
          outputLanguage: result.outputLanguage,
          machineText: result.text,
          provider: result.provider,
          model: result.model,
        }),
      );
    },
  );
  app.post<{ Params: { farmId: string; submissionId: string } }>(
    '/api/farms/:farmId/submissions/:submissionId/transcription',
    async (request, reply) => {
      const farmId = z.string().uuid().parse(request.params.farmId);
      const submissionId = z.string().uuid().parse(request.params.submissionId);
      const report = await work.reportById(farmId, submissionId);
      if (!report)
        return reply.code(404).send({ error: 'not_found', message: 'Submission not found.' });
      if (report.transcription) return report.transcription;
      const voice = report.media.find((item) => item.kind === 'voice');
      if (!voice)
        return reply.code(422).send({
          error: 'voice_evidence_missing',
          message: 'The report has no voice evidence.',
        });
      const farm = await repository.get(farmId);
      const result = await transcription.transcribe({
        audioUri: voice.uri,
        sourceLanguage: farm.operatorLanguage,
        outputLanguage: farm.plannerLanguage,
      });
      return reply.code(201).send(
        await work.recordSubmissionTranscription(farmId, report.id, {
          sourceAudioUri: voice.uri,
          sourceLanguage: farm.operatorLanguage,
          outputLanguage: result.outputLanguage,
          machineText: result.text,
          provider: result.provider,
          model: result.model,
        }),
      );
    },
  );
  app.post<{ Params: { farmId: string; submissionId: string } }>(
    '/api/farms/:farmId/submissions/:submissionId/transcription/manual',
    async (request, reply) => {
      const farmId = z.string().uuid().parse(request.params.farmId);
      const submissionId = z.string().uuid().parse(request.params.submissionId);
      const input = CreateManualSubmissionTranscriptionSchema.parse(request.body);
      const report = await work.reportById(farmId, submissionId);
      if (!report)
        return reply.code(404).send({ error: 'not_found', message: 'Submission not found.' });
      const voice = report.media.find((item) => item.kind === 'voice');
      if (!voice)
        return reply.code(422).send({
          error: 'voice_evidence_missing',
          message: 'The report has no voice evidence.',
        });
      const farm = await repository.get(farmId);
      return reply.code(201).send(
        await work.recordSubmissionTranscription(farmId, submissionId, {
          sourceAudioUri: voice.uri,
          sourceLanguage: farm.operatorLanguage,
          outputLanguage: farm.plannerLanguage,
          machineText: input.transcriptText,
          provider: 'human-reviewer',
          model: 'manual-entry',
          transcribedBy: input.transcribedBy,
        }),
      );
    },
  );
  app.post<{ Params: { farmId: string; submissionId: string } }>(
    '/api/farms/:farmId/submissions/:submissionId/transcription/confirm',
    async (request) =>
      work.confirmSubmissionTranscription(
        z.string().uuid().parse(request.params.farmId),
        z.string().uuid().parse(request.params.submissionId),
        ConfirmSubmissionTranscriptionSchema.parse(request.body),
      ),
  );
  app.post<{ Params: { farmId: string } }>(
    '/api/farms/:farmId/planner/notices',
    async (request, reply) => {
      const farmId = z.string().uuid().parse(request.params.farmId);
      await repository.get(farmId);
      return reply
        .code(201)
        .send(await work.addPlannerNotice(farmId, CreatePlannerNoticeSchema.parse(request.body)));
    },
  );
  app.post<{ Params: { farmId: string; submissionId: string } }>(
    '/api/farms/:farmId/submissions/:submissionId/complete-review',
    async (request) => {
      const farmId = z.string().uuid().parse(request.params.farmId);
      const submissionId = z.string().uuid().parse(request.params.submissionId);
      const beforeReview = await work.get(farmId);
      const alreadyReviewed = beforeReview.reviews.some(
        (review) => review.submissionId === submissionId,
      );
      const completed = await work.completeReviewedSubmission(
        farmId,
        submissionId,
        CompleteSubmissionReviewSchema.parse(request.body),
        await repository.get(farmId),
      );
      let insight = null;
      let suggestion = null;
      try {
        suggestion = await reviewSuggestions.evaluate(farmId, submissionId);
        request.log.info(
          { submissionId, result: suggestion ? 'suggested' : 'not_warranted' },
          'AI follow-up evaluation completed',
        );
      } catch (error) {
        request.log.warn(
          { error, submissionId, result: 'failed' },
          'Follow-up generation failed; review remains saved and evaluation can be retried',
        );
      }
      if (completed.completedPlan && !alreadyReviewed) {
        try {
          const state = await work.get(farmId);
          const tasks = state.plannerTasks.filter(
            (task) => task.planId === completed.completedPlan!.id,
          );
          const submissions = state.submissions.filter((submission) =>
            tasks.some((task) => task.id === submission.taskId),
          );
          const generated = await generatePlanCompletionInsight(
            await reads.planCompletionInsightContext(farmId, completed.completedPlan.id),
          );
          if (generated)
            insight = await work.storeGeneratedInsight(farmId, {
              ...generated,
              sourcePlanId: completed.completedPlan.id,
              contributingTaskIds: tasks.map((task) => task.id),
              contributingSubmissionIds: submissions.map((submission) => submission.id),
              sourcePlace: [
                ...new Set(submissions.map((submission) => submission.placeLabel)),
              ].join(', '),
              supportLabel: `Supported by ${submissions.length} human-confirmed report${submissions.length === 1 ? '' : 's'}`,
            });
        } catch (error) {
          request.log.warn(
            { error },
            'Plan insight drafting failed; review completion remains saved',
          );
        }
      }
      return { ...completed, insight, suggestion };
    },
  );
  app.post<{ Params: { farmId: string; insightId: string } }>(
    '/api/farms/:farmId/planner/insights/:insightId/validate',
    async (request) =>
      work.validatePlannerInsight(
        z.string().uuid().parse(request.params.farmId),
        z.string().uuid().parse(request.params.insightId),
      ),
  );
  app.post<{ Params: { farmId: string; taskId: string } }>(
    '/api/farms/:farmId/planner/tasks/:taskId/evidence-requests',
    async (request, reply) =>
      reply
        .code(201)
        .send(
          await work.requestPlannerEvidence(
            z.string().uuid().parse(request.params.farmId),
            z.string().uuid().parse(request.params.taskId),
            CreatePlannerEvidenceRequestSchema.parse(request.body),
          ),
        ),
  );
  app.post<{ Params: { farmId: string; insightId: string } }>(
    '/api/farms/:farmId/planner/insights/:insightId/share',
    async (request) =>
      work.sharePlannerInsight(
        z.string().uuid().parse(request.params.farmId),
        z.string().uuid().parse(request.params.insightId),
        SharePlannerInsightSchema.parse(request.body),
      ),
  );
  app.post<{ Params: { farmId: string } }>(
    '/api/farms/:farmId/planner/tasks/batch',
    async (request, reply) => {
      const farmId = z.string().uuid().parse(request.params.farmId);
      const inputs = z.array(CreatePlannerTaskSchema).min(1).max(50).parse(request.body);
      const prepared = [];
      for (const input of inputs) prepared.push(await preparePlannerTask(farmId, input));
      const tasks = await work.addPlannerTasks(farmId, prepared);
      for (const task of tasks) queuePlannerTranscripts(farmId, task.id);
      return reply.code(201).send(tasks);
    },
  );
  app.post<{ Params: { farmId: string } }>('/api/farms/:farmId/sources', async (request, reply) =>
    reply
      .code(201)
      .send(await work.addSource(request.params.farmId, CreateSourceSchema.parse(request.body))),
  );
  app.post<{ Params: { farmId: string } }>('/api/farms/:farmId/markers', async (request, reply) =>
    reply
      .code(201)
      .send(await work.addMarker(request.params.farmId, CreateMarkerSchema.parse(request.body))),
  );
  app.post<{ Params: { farmId: string; markerId: string } }>(
    '/api/farms/:farmId/markers/:markerId/activate',
    async (request) => work.activateMarker(request.params.farmId, request.params.markerId),
  );
  app.post<{ Params: { farmId: string } }>('/api/farms/:farmId/plans', async (request, reply) =>
    reply
      .code(201)
      .send(await work.addPlan(request.params.farmId, CreatePlanSchema.parse(request.body))),
  );
  app.post<{ Params: { farmId: string; planId: string } }>(
    '/api/farms/:farmId/plans/:planId/approve',
    async (request) => work.approvePlan(request.params.farmId, request.params.planId),
  );
  app.post<{ Params: { farmId: string } }>(
    '/api/farms/:farmId/planner/suggestions/ensure',
    async (request) => {
      const farmId = z.string().uuid().parse(request.params.farmId);
      const setup = await plannerSetups.get(farmId);
      await work.ensureInstrumentSuggestion(farmId, setup);
      const state = await work.get(farmId);
      const establishedIds = state.plannerTasks
        .filter((task) => task.status === 'completed' && task.instrumentKind)
        .map((task) => task.id)
        .sort();
      const pending = state.plannerSuggestions.filter((suggestion) =>
        hasUnpreparedSuggestionTasks(suggestion, state.plannerTasks),
      );
      if (!establishedIds.length) return pending;
      const contextKey = `setup-v${setup.version}:instruments:${establishedIds.join(',')}`;
      if (state.plannerSuggestionContextKey === contextKey) return pending;
      await work.storePlannerSuggestions(
        farmId,
        contextKey,
        await suggestInstrumentPlans(await reads.instrumentSuggestionContext(farmId)),
      );
      const refreshed = await work.get(farmId);
      return refreshed.plannerSuggestions.filter((suggestion) =>
        hasUnpreparedSuggestionTasks(suggestion, refreshed.plannerTasks),
      );
    },
  );
  app.post<{ Params: { farmId: string; suggestionId: string } }>(
    '/api/farms/:farmId/planner/suggestions/:suggestionId/decision',
    async (request) => {
      const input = PlannerSuggestionDecisionSchema.parse(request.body);
      return work.decidePlannerSuggestion(
        z.string().uuid().parse(request.params.farmId),
        z.string().uuid().parse(request.params.suggestionId),
        input.decision,
      );
    },
  );
  app.post<{ Params: { farmId: string; suggestionId: string; itemId: string } }>(
    '/api/farms/:farmId/planner/suggestions/:suggestionId/tasks/:itemId/decision',
    async (request) =>
      work.decideSuggestedTask(
        z.string().uuid().parse(request.params.farmId),
        z.string().uuid().parse(request.params.suggestionId),
        request.params.itemId,
        SuggestedTaskDecisionSchema.parse(request.body).decision,
      ),
  );
  app.post<{ Params: { farmId: string; submissionId: string } }>(
    '/api/farms/:farmId/submissions/:submissionId/suggestions/retry',
    async (request) => ({
      suggestion: await reviewSuggestions.evaluate(
        z.string().uuid().parse(request.params.farmId),
        z.string().uuid().parse(request.params.submissionId),
      ),
    }),
  );
  if (process.env.NODE_ENV !== 'production')
    app.post<{ Params: { farmId: string } }>(
      '/api/farms/:farmId/testing/observations',
      async (request, reply) => {
        const farmId = z.string().uuid().parse(request.params.farmId);
        const input = TestObservationSchema.parse(request.body);
        const farm = await repository.get(farmId);
        const activePlaces = farm.places.filter((place) => !place.validTo);
        const place = input.placeId
          ? activePlaces.find((candidate) => candidate.id === input.placeId)
          : activePlaces.find((candidate) =>
              candidate.identifiers.some(
                (identifier) =>
                  !identifier.validTo &&
                  identifier.type === 'local_name' &&
                  identifier.value.toLowerCase() === input.placeLabel?.toLowerCase(),
              ),
            );
        if (!place)
          return reply.code(404).send({
            error: 'place_not_found',
            message: 'The test observation must use an existing active farm place.',
          });
        const placeLabel =
          place.identifiers.find(
            (identifier) =>
              !identifier.validTo && identifier.type === 'local_name' && identifier.isPrimary,
          )?.value ??
          place.identifiers.find((identifier) => !identifier.validTo)?.value ??
          'Farm place';
        const submissionId = randomUUID();
        const voiceId = randomUUID();
        const submission = {
          id: submissionId,
          kind: 'unplanned' as const,
          taskId: null,
          assignmentSnapshot: null,
          farmId,
          placeId: place.id,
          placeLabel,
          markerId: null,
          markerLabel: null,
          operatorLabel: farm.operatorLabel,
          actualPerformer: input.actualPerformer,
          media: [
            {
              id: voiceId,
              kind: 'voice' as const,
              uri: testVoiceDataUri,
              capturedAt: input.capturedAt,
              placeId: place.id,
              markerLabel: null,
            },
            {
              id: randomUUID(),
              kind: 'photo' as const,
              uri: testPhotoDataUri,
              capturedAt: input.capturedAt,
              placeId: place.id,
              markerLabel: null,
            },
          ],
          capturedAt: input.capturedAt,
          syncState: 'pending' as const,
        };
        await work.sync(farmId, SyncRequestSchema.parse({ submissions: [submission] }));
        const transcription = await work.recordSubmissionTranscription(farmId, submissionId, {
          sourceAudioUri: testVoiceDataUri,
          sourceLanguage: farm.operatorLanguage,
          outputLanguage: farm.plannerLanguage,
          machineText: input.machineText,
          provider: 'munda-development-fixture',
          model: 'provided-test-transcript',
        });
        return reply.code(201).send({
          submission: await work.reportById(farmId, submissionId),
          transcription,
          plannerAction: 'Refresh the planner to see this observation under Needs your review.',
        });
      },
    );
  app.post<{ Params: { farmId: string }; Headers: { authorization?: string } }>(
    '/api/farms/:farmId/sync',
    async (request) => {
      const body = SyncRequestSchema.parse(request.body ?? {});
      assertDeviceToken(body.deviceId, request.headers.authorization);
      return work.sync(request.params.farmId, body);
    },
  );
  app.get<{ Params: { farmId: string; submissionId: string } }>(
    '/api/farms/:farmId/submissions/:submissionId/export.pdf',
    async (request, reply) => {
      const state = await work.get(request.params.farmId);
      const submission = state.submissions.find((x) => x.id === request.params.submissionId);
      if (!submission)
        return reply.code(404).send({ error: 'not_found', message: 'Submission not found' });
      const review = state.reviews.find((item) => item.submissionId === submission.id);
      const photos = await Promise.all(
        submission.media
          .filter((item) => item.kind === 'photo')
          .map(async (item) => ({ item, image: await loadPdfImage(item.uri) })),
      );
      const chunks: Buffer[] = [];
      const doc = new PDFDocument({ margin: 48 });
      doc.on('data', (chunk) => chunks.push(chunk));
      const done = new Promise<Buffer>((resolve) =>
        doc.on('end', () => resolve(Buffer.concat(chunks))),
      );
      doc.fontSize(22).text('Munda observation record');
      doc
        .moveDown()
        .fontSize(12)
        .text(
          `Record: ${submission.kind === 'unplanned' ? 'Unplanned reality report' : (submission.assignmentSnapshot?.title ?? 'Assigned observation')}`,
        )
        .text(`Place: ${submission.placeLabel}`)
        .text(`Captured: ${submission.capturedAt}`)
        .text(`Operator: ${submission.operatorLabel}`)
        .text(`Performed by: ${submission.actualPerformer}`)
        .text(`Reviewed: ${review?.reviewedAt ?? 'Not yet reviewed'}`);
      doc
        .moveDown()
        .fontSize(16)
        .text('Confirmed transcript')
        .fontSize(11)
        .text(
          submission.transcription?.confirmedText ??
            'No human-confirmed transcript was available when this record was exported.',
        );
      if (review?.note) {
        doc.moveDown().fontSize(16).text('Reviewer notes').fontSize(11).text(review.note);
      }
      doc.moveDown().fontSize(16).text('Photo evidence');
      for (const [index, photo] of photos.entries()) {
        if (doc.y > 560) doc.addPage();
        doc
          .moveDown(0.5)
          .fontSize(10)
          .text(`Photo ${index + 1} · captured ${photo.item.capturedAt}`);
        if (photo.image) {
          try {
            doc.image(photo.image, { fit: [500, 330], align: 'center' });
          } catch {
            doc
              .fontSize(10)
              .fillColor('#666666')
              .text('Image could not be embedded.')
              .fillColor('#000000');
          }
        } else {
          doc
            .fontSize(10)
            .fillColor('#666666')
            .text(
              'This image format cannot be embedded in the PDF; it remains in the source record.',
            )
            .fillColor('#000000');
        }
      }
      doc
        .moveDown()
        .fontSize(16)
        .text('Provenance')
        .fontSize(9)
        .text(`Submission ID: ${submission.id}`)
        .text(`Review ID: ${review?.id ?? 'Not reviewed'}`)
        .text(`Transcript provider: ${submission.transcription?.provider ?? 'Unavailable'}`)
        .text(
          `Transcript confirmed by: ${submission.transcription?.confirmedBy ?? 'Not confirmed'}`,
        )
        .text(
          `${submission.media.filter((item) => item.kind === 'voice').length} original voice recording(s); ${photos.length} evidence photo(s) retained in the source record.`,
        );
      doc.end();
      const pdf = await done;
      return reply
        .type('application/pdf')
        .header(
          'content-disposition',
          `attachment; filename="munda-observation-${submission.id}.pdf"`,
        )
        .send(pdf);
    },
  );

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof Error && 'issues' in error)
      return reply
        .code(400)
        .send({ error: 'validation_error', message: 'The request was not valid.', details: error });
    if (error instanceof FarmNotFoundError)
      return reply.code(404).send({ error: 'not_found', message: error.message });
    if (error instanceof VersionConflictError)
      return reply.code(409).send({
        error: 'version_conflict',
        message: error.message,
        details: { currentVersion: error.currentVersion },
      });
    if (error instanceof InvariantError)
      return reply.code(422).send({ error: 'invariant_error', message: error.message });
    if (error instanceof WeatherLocationNotFoundError)
      return reply.code(404).send({ error: 'weather_location_not_found', message: error.message });
    if (error instanceof WeatherProviderError)
      return reply.code(502).send({
        error: 'weather_provider_unavailable',
        message: 'The weather forecast is temporarily unavailable.',
      });
    if (error instanceof TranscriptionProviderUnavailableError)
      return reply.code(502).send({
        error: 'transcription_provider_unavailable',
        message: error.message,
      });
    app.log.error(error);
    return reply
      .code(500)
      .send({ error: 'internal_error', message: 'Munda could not complete that action.' });
  });
  return app;
}
