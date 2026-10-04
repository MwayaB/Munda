import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from './app.js';
const farmPayload = {
  name: 'Lindeni Farm',
  locality: 'Neno',
  plannerLabel: 'Kelton — planner/reviewer',
  operatorLabel: 'Muhammad — operator',
};

afterEach(() => vi.unstubAllEnvs());

async function prepared() {
  const app = createApp();
  let farm = (await app.inject({ method: 'POST', url: '/api/farms', payload: farmPayload })).json();
  farm = (
    await app.inject({
      method: 'POST',
      url: `/api/farms/${farm.id}/places`,
      payload: { expectedVersion: farm.version, localName: 'Munda wa Pansi', placeType: 'field' },
    })
  ).json();
  const placeId = farm.places[0].id;
  const marker = (
    await app.inject({
      method: 'POST',
      url: `/api/farms/${farm.id}/markers`,
      payload: {
        placeId,
        label: 'MP-01',
        recipe: 'Carved local hardwood stake',
        expectedDurability: 'One season',
      },
    })
  ).json();
  await app.inject({
    method: 'POST',
    url: `/api/farms/${farm.id}/markers/${marker.id}/activate`,
    payload: {},
  });
  const plan = (
    await app.inject({
      method: 'POST',
      url: `/api/farms/${farm.id}/plans`,
      payload: {
        goalStatement: 'Complete seasonal field work',
        season: '2026/27',
        title: 'Season work',
        actions: ['Instrument field', 'Observe work'],
        source: 'manual',
      },
    })
  ).json();
  const instructionRecordingId = crypto.randomUUID();
  const reportPromptRecordingId = crypto.randomUUID();
  const task = (
    await app.inject({
      method: 'POST',
      url: `/api/farms/${farm.id}/planner/tasks`,
      payload: {
        title: 'Observe field work',
        subject: 'Farm generally',
        placeLabel: 'Munda wa Pansi',
        planTitle: plan.title,
        instructionAudioUri: 'media://human-chichewa-1',
        instructionRecordingId,
        reportPromptAudioUri: 'media://human-chichewa-prompt',
        reportPromptRecordingId,
        minimumPhotos: 1,
        markerRequired: true,
        performerRequired: true,
      },
    })
  ).json();
  return { app, farm, placeId, marker, plan, task };
}

describe('Munda MVP enforcement', () => {
  it('generates both planner transcripts in the background without delaying task delivery', async () => {
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const transcribe = vi.fn(async () => {
      await blocked;
      return {
        text: 'Recorded instructions',
        provider: 'test',
        model: 'test',
        outputLanguage: 'en',
      };
    });
    const app = createApp(undefined, undefined, undefined, { transcribe });
    const farm = (
      await app.inject({ method: 'POST', url: '/api/farms', payload: farmPayload })
    ).json();
    const created = await app.inject({
      method: 'POST',
      url: `/api/farms/${farm.id}/planner/tasks`,
      payload: {
        title: 'Inspect marker',
        placeLabel: 'Lower field',
        subject: 'Farm generally',
        instructionAudioUri: 'media://instructions',
        instructionRecordingId: crypto.randomUUID(),
        reportPromptAudioUri: 'media://evidence',
        reportPromptRecordingId: crypto.randomUUID(),
        minimumPhotos: 1,
        markerRequired: false,
        performerRequired: true,
      },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().status).toBe('waiting_for_sync');
    release();
    await vi.waitFor(async () => {
      const state = (await app.inject({ method: 'GET', url: `/api/farms/${farm.id}/work` })).json();
      expect(state.plannerTasks[0].voiceTranscripts?.evidence?.machineText).toBe(
        'Recorded instructions',
      );
      expect(state.plannerTasks[0].status).toBe('waiting_for_sync');
    });
    expect(transcribe).toHaveBeenCalledTimes(2);
    await app.close();
  });
  it('supports manual planner transcripts without ASR and returns saved transcripts on repeat', async () => {
    vi.stubEnv('MUNDA_TRANSCRIPTION_PROVIDER', 'disabled');
    const { app, farm, task } = await prepared();
    const url = `/api/farms/${farm.id}/planner/tasks/${task.id}/voice/instructions/transcript`;
    expect(
      (await app.inject({ method: 'POST', url, payload: { action: 'generate' } })).statusCode,
    ).toBe(502);
    expect(
      (await app.inject({ method: 'POST', url, payload: { action: 'confirm', text: ' ' } }))
        .statusCode,
    ).toBe(400);
    const saved = await app.inject({
      method: 'POST',
      url,
      payload: { action: 'confirm', text: 'Inspect the field marker.' },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({
      provider: 'human-planner',
      confirmedBy: farm.plannerLabel,
      confirmedText: 'Inspect the field marker.',
      sourceAudioUri: task.instructionAudioUri,
    });
    const again = await app.inject({ method: 'POST', url, payload: { action: 'generate' } });
    expect(again.json().id).toBe(saved.json().id);
    const state = (await app.inject({ method: 'GET', url: `/api/farms/${farm.id}/work` })).json();
    expect(state.plannerTasks[0].voiceTranscripts.instructions.confirmedText).toBe(
      'Inspect the field marker.',
    );
    await app.close();
  });
  it('persists planner-created tasks with plan, place and voice provenance', async () => {
    const app = createApp();
    const farm = (
      await app.inject({ method: 'POST', url: '/api/farms', payload: farmPayload })
    ).json();
    const instructionRecordingId = crypto.randomUUID();
    const reportPromptRecordingId = crypto.randomUUID();
    const created = await app.inject({
      method: 'POST',
      url: `/api/farms/${farm.id}/planner/tasks`,
      payload: {
        title: 'Check pigeon pea emergence',
        subject: 'Crop · Pigeon peas',
        placeLabel: 'Lower field',
        planTitle: 'Pigeon pea establishment',
        planGoal: 'Establish a healthy pigeon pea stand.',
        instructionAudioUri: `/api/media/${instructionRecordingId}`,
        instructionRecordingId,
        reportPromptAudioUri: `/api/media/${reportPromptRecordingId}`,
        reportPromptRecordingId,
        minimumPhotos: 2,
        markerRequired: true,
        performerRequired: true,
      },
    });

    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({
      title: 'Check pigeon pea emergence',
      placeLabel: 'Lower field',
      planTitle: 'Pigeon pea establishment',
      status: 'waiting_for_sync',
      instructionRecordingId,
      reportPromptRecordingId,
    });
    const work = await app.inject({ method: 'GET', url: `/api/farms/${farm.id}/work` });
    expect(work.json().plannerTasks).toHaveLength(1);
    const persistedFarm = await app.inject({ method: 'GET', url: `/api/farms/${farm.id}` });
    expect(persistedFarm.json().places[0].identifiers[0].value).toBe('Lower field');
    await app.close();
  });

  it('synchronises planner work and advances its acknowledged delivery lifecycle', async () => {
    const app = createApp();
    const farm = (
      await app.inject({ method: 'POST', url: '/api/farms', payload: farmPayload })
    ).json();
    const instructionRecordingId = crypto.randomUUID();
    const reportPromptRecordingId = crypto.randomUUID();
    const task = (
      await app.inject({
        method: 'POST',
        url: `/api/farms/${farm.id}/planner/tasks`,
        payload: {
          title: 'Check crop emergence',
          subject: 'Crop',
          placeLabel: 'Lower field',
          instructionAudioUri: `/api/media/${instructionRecordingId}`,
          instructionRecordingId,
          reportPromptAudioUri: `/api/media/${reportPromptRecordingId}`,
          reportPromptRecordingId,
          minimumPhotos: 1,
          markerRequired: false,
          performerRequired: true,
        },
      })
    ).json();
    const noticeRecordingId = crypto.randomUUID();
    const notice = (
      await app.inject({
        method: 'POST',
        url: `/api/farms/${farm.id}/planner/notices`,
        payload: {
          title: 'Rain expected',
          context: 'Protect stored inputs.',
          audioUri: `/api/media/${noticeRecordingId}`,
          recordingId: noticeRecordingId,
        },
      })
    ).json();
    const evidenceRecordingId = crypto.randomUUID();
    const evidenceRequest = (
      await app.inject({
        method: 'POST',
        url: `/api/farms/${farm.id}/planner/tasks/${task.id}/evidence-requests`,
        payload: {
          reason: 'Please record a clearer view.',
          guidanceAudioUri: `/api/media/${evidenceRecordingId}`,
          recordingId: evidenceRecordingId,
        },
      })
    ).json().request;

    const downloaded = await app.inject({
      method: 'POST',
      url: `/api/farms/${farm.id}/sync`,
      payload: {},
    });
    expect(downloaded.statusCode).toBe(200);
    expect(downloaded.json()).toMatchObject({
      plannerTasks: [{ id: task.id, status: 'waiting_for_sync' }],
      plannerNotices: [{ id: notice.id, delivery: 'waiting_for_sync' }],
      evidenceRequests: [{ id: evidenceRequest.id, status: 'waiting_for_sync' }],
    });

    const acknowledged = await app.inject({
      method: 'POST',
      url: `/api/farms/${farm.id}/sync`,
      payload: {
        acknowledgedPlannerTaskIds: [task.id],
        heardPlannerNoticeIds: [notice.id],
        acknowledgedEvidenceRequestIds: [evidenceRequest.id],
      },
    });
    expect(acknowledged.statusCode).toBe(200);
    expect(acknowledged.json().plannerTasks[0].status).toBe('in_field');
    expect(acknowledged.json().plannerNotices).toEqual([]);
    expect(acknowledged.json().evidenceRequests[0].status).toBe('in_field');

    const submittedAt = new Date().toISOString();
    const submitted = await app.inject({
      method: 'POST',
      url: `/api/farms/${farm.id}/sync`,
      payload: {
        submissions: [
          {
            id: crypto.randomUUID(),
            kind: 'assigned',
            taskId: task.id,
            assignmentSnapshot: downloaded.json().plannerTasks[0],
            farmId: farm.id,
            placeId: task.placeId,
            placeLabel: task.placeLabel,
            markerId: null,
            markerLabel: null,
            operatorLabel: farmPayload.operatorLabel,
            actualPerformer: 'Seasonal hand',
            media: [
              {
                id: crypto.randomUUID(),
                kind: 'voice',
                uri: '/api/media/operator-voice',
                capturedAt: submittedAt,
                placeId: task.placeId,
                markerLabel: null,
              },
              {
                id: crypto.randomUUID(),
                kind: 'photo',
                uri: '/api/media/operator-photo',
                capturedAt: submittedAt,
                placeId: task.placeId,
                markerLabel: null,
              },
            ],
            capturedAt: submittedAt,
            syncState: 'pending',
          },
        ],
      },
    });
    expect(submitted.statusCode).toBe(200);
    expect(submitted.json().plannerTasks).toEqual([]);
    expect(submitted.json().evidenceRequests).toEqual([]);
    const work = (await app.inject({ method: 'GET', url: `/api/farms/${farm.id}/work` })).json();
    expect(work.plannerTasks[0].status).toBe('needs_review');
    expect(work.plannerEvidenceRequests[0].status).toBe('fulfilled');
    await app.close();
  });

  it('makes all prepared plan tasks live in one batch', async () => {
    const app = createApp();
    const farm = (
      await app.inject({ method: 'POST', url: '/api/farms', payload: farmPayload })
    ).json();
    const task = (title: string, placeLabel: string) => {
      const instructionRecordingId = crypto.randomUUID();
      const reportPromptRecordingId = crypto.randomUUID();
      return {
        title,
        subject: 'Farm instrumentation',
        placeLabel,
        planTitle: 'Instrument the farm',
        planGoal: 'Make farm change observable over time.',
        instructionAudioUri: `/api/media/${instructionRecordingId}`,
        instructionRecordingId,
        reportPromptAudioUri: `/api/media/${reportPromptRecordingId}`,
        reportPromptRecordingId,
        minimumPhotos: 2,
        markerRequired: true,
        performerRequired: true,
      };
    };
    const created = await app.inject({
      method: 'POST',
      url: `/api/farms/${farm.id}/planner/tasks/batch`,
      payload: [task('Make a rain gauge', 'Homestead'), task('Place field markers', 'Lower field')],
    });

    expect(created.statusCode).toBe(201);
    expect(created.json()).toHaveLength(2);
    const work = (await app.inject({ method: 'GET', url: `/api/farms/${farm.id}/work` })).json();
    expect(work.plannerTasks).toHaveLength(2);
    expect(work.plans).toHaveLength(1);
    expect(work.plans[0].actions).toEqual(['Make a rain gauge', 'Place field markers']);
    await app.close();
  });

  it('persists planner voice updates for later delivery', async () => {
    const app = createApp();
    const farm = (
      await app.inject({ method: 'POST', url: '/api/farms', payload: farmPayload })
    ).json();
    const recordingId = crypto.randomUUID();
    const created = await app.inject({
      method: 'POST',
      url: `/api/farms/${farm.id}/planner/notices`,
      payload: {
        title: 'Rain is expected tomorrow',
        context: 'Protect stored inputs before evening.',
        audioUri: `/api/media/${recordingId}`,
        recordingId,
      },
    });

    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({
      farmId: farm.id,
      recordingId,
      delivery: 'waiting_for_sync',
    });
    const work = (await app.inject({ method: 'GET', url: `/api/farms/${farm.id}/work` })).json();
    expect(work.plannerNotices).toHaveLength(1);
    await app.close();
  });

  it('requires transcript confirmation before completing a reviewed report', async () => {
    const transcribe = vi.fn().mockResolvedValue({
      text: 'Most pigeon peas emerged evenly after the rain.',
      provider: 'test-transcriber',
      model: 'test-model',
      outputLanguage: 'en',
    });
    const app = createApp(undefined, undefined, undefined, { transcribe });
    const farm = (
      await app.inject({ method: 'POST', url: '/api/farms', payload: farmPayload })
    ).json();
    const instructionRecordingId = crypto.randomUUID();
    const reportPromptRecordingId = crypto.randomUUID();
    const task = (
      await app.inject({
        method: 'POST',
        url: `/api/farms/${farm.id}/planner/tasks`,
        payload: {
          title: 'Check crop emergence',
          subject: 'Crop · Pigeon peas',
          placeLabel: 'Lower field',
          planTitle: null,
          instructionAudioUri: `/api/media/${instructionRecordingId}`,
          instructionRecordingId,
          reportPromptAudioUri: `/api/media/${reportPromptRecordingId}`,
          reportPromptRecordingId,
          minimumPhotos: 2,
          markerRequired: false,
          performerRequired: true,
        },
      })
    ).json();
    const capturedAt = new Date().toISOString();
    const submissionId = crypto.randomUUID();
    const voiceUri = `/api/media/${crypto.randomUUID()}`;
    const submission = {
      id: submissionId,
      kind: 'assigned',
      taskId: task.id,
      assignmentSnapshot: task,
      farmId: farm.id,
      placeId: task.placeId,
      placeLabel: task.placeLabel,
      markerId: null,
      markerLabel: null,
      operatorLabel: farmPayload.operatorLabel,
      actualPerformer: 'Seasonal hand',
      media: [
        {
          id: crypto.randomUUID(),
          kind: 'voice',
          uri: voiceUri,
          capturedAt,
          placeId: task.placeId,
          markerLabel: null,
        },
        ...[1, 2].map(() => ({
          id: crypto.randomUUID(),
          kind: 'photo',
          uri: `/api/media/${crypto.randomUUID()}`,
          capturedAt,
          placeId: task.placeId,
          markerLabel: null,
        })),
      ],
      capturedAt,
      syncState: 'pending',
    };
    const insufficientEvidence = await app.inject({
      method: 'POST',
      url: `/api/farms/${farm.id}/sync`,
      payload: {
        submissions: [
          {
            ...submission,
            id: crypto.randomUUID(),
            media: submission.media.filter((item, index) => item.kind === 'voice' || index === 1),
          },
        ],
      },
    });
    expect(insufficientEvidence.statusCode).toBe(400);
    const deviceSuppliedTranscript = await app.inject({
      method: 'POST',
      url: `/api/farms/${farm.id}/sync`,
      payload: {
        submissions: [
          {
            ...submission,
            id: crypto.randomUUID(),
            transcription: {
              id: crypto.randomUUID(),
              sourceAudioUri: voiceUri,
              sourceLanguage: 'ny',
              outputLanguage: 'en',
              machineText: 'Fabricated on device',
              provider: 'device',
              model: 'none',
              createdAt: capturedAt,
              confirmedText: 'Fabricated confirmation',
              confirmedBy: 'Unknown',
              confirmedAt: capturedAt,
            },
          },
        ],
      },
    });
    expect(deviceSuppliedTranscript.statusCode).toBe(400);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/farms/${farm.id}/sync`,
          payload: { submissions: [submission] },
        })
      ).statusCode,
    ).toBe(200);
    const machine = await app.inject({
      method: 'POST',
      url: `/api/farms/${farm.id}/planner/tasks/${task.id}/transcription`,
    });
    expect(machine.statusCode).toBe(201);
    expect(machine.json()).toMatchObject({
      sourceAudioUri: voiceUri,
      machineText: 'Most pigeon peas emerged evenly after the rain.',
      provider: 'test-transcriber',
      confirmedText: null,
    });
    expect(transcribe).toHaveBeenCalledWith({
      audioUri: voiceUri,
      sourceLanguage: 'ny',
      outputLanguage: 'en',
    });
    const rejectedBeforeConfirmation = await app.inject({
      method: 'POST',
      url: `/api/farms/${farm.id}/submissions/${submissionId}/complete-review`,
      payload: { confirmedText: '', confirmedBy: 'Kelton' },
    });
    expect(rejectedBeforeConfirmation.statusCode).toBe(400);
    const completed = await app.inject({
      method: 'POST',
      url: `/api/farms/${farm.id}/submissions/${submissionId}/complete-review`,
      payload: {
        confirmedText: 'Most pigeon peas emerged evenly; the operator did not mention rain.',
        confirmedBy: 'Kelton',
      },
    });
    expect(completed.statusCode).toBe(200);
    expect(completed.json()).toMatchObject({
      insight: null,
      task: { status: 'completed' },
      submission: {
        transcription: {
          machineText: 'Most pigeon peas emerged evenly after the rain.',
          confirmedText: 'Most pigeon peas emerged evenly; the operator did not mention rain.',
          confirmedBy: 'Kelton',
        },
      },
    });
    const work = (await app.inject({ method: 'GET', url: `/api/farms/${farm.id}/work` })).json();
    expect(work.plannerInsights).toHaveLength(0);
    const sync = (
      await app.inject({
        method: 'POST',
        url: `/api/farms/${farm.id}/sync`,
        payload: {},
      })
    ).json();
    expect(sync.reviews).toEqual([]);
    await app.close();
  });

  it('persists a voice-guided request for more task evidence', async () => {
    const app = createApp();
    const farm = (
      await app.inject({ method: 'POST', url: '/api/farms', payload: farmPayload })
    ).json();
    const instructionRecordingId = crypto.randomUUID();
    const reportPromptRecordingId = crypto.randomUUID();
    const task = (
      await app.inject({
        method: 'POST',
        url: `/api/farms/${farm.id}/planner/tasks`,
        payload: {
          title: 'Check the field marker',
          subject: 'Farm instrumentation',
          placeLabel: 'Lower field',
          planTitle: null,
          instructionAudioUri: `/api/media/${instructionRecordingId}`,
          instructionRecordingId,
          reportPromptAudioUri: `/api/media/${reportPromptRecordingId}`,
          reportPromptRecordingId,
          minimumPhotos: 2,
          markerRequired: true,
          performerRequired: true,
        },
      })
    ).json();
    const recordingId = crypto.randomUUID();
    const created = await app.inject({
      method: 'POST',
      url: `/api/farms/${farm.id}/planner/tasks/${task.id}/evidence-requests`,
      payload: {
        reason: 'Marker visible in a photo',
        guidanceAudioUri: `/api/media/${recordingId}`,
        recordingId,
      },
    });

    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({
      request: { taskId: task.id, recordingId, status: 'waiting_for_sync' },
      task: { status: 'waiting_for_sync' },
    });
    const work = (await app.inject({ method: 'GET', url: `/api/farms/${farm.id}/work` })).json();
    expect(work.plannerEvidenceRequests).toHaveLength(1);
    await app.close();
  });

  it('records an empty AI suggestion run so dashboard reloads do not call again', async () => {
    vi.stubEnv('MUNDA_AI_PROVIDER', 'disabled');
    const app = createApp(undefined, undefined, undefined, {
      transcribe: async () => ({
        text: 'The rain gauge is installed.',
        provider: 'test-transcriber',
        model: 'test-model',
        outputLanguage: 'en',
      }),
    });
    const farm = (
      await app.inject({ method: 'POST', url: '/api/farms', payload: farmPayload })
    ).json();
    const setup = {
      planner: 'Mwaya',
      operator: 'Farm operator',
      operatorLanguage: 'Chichewa',
      farm: 'Pilot farm',
      location: 'Neno, Malawi',
      useLocation: false,
      water: ['Rain fed'],
      date: '2026-09-02',
      crops: ['Pigeon peas'],
      livestock: [],
      goal: 'Improve seasonal decisions',
      places: ['Lower field'],
    };
    await app.inject({
      method: 'PUT',
      url: `/api/farms/${farm.id}/setup`,
      headers: { 'if-none-match': '*' },
      payload: setup,
    });
    const instructionRecordingId = crypto.randomUUID();
    const reportPromptRecordingId = crypto.randomUUID();
    const task = (
      await app.inject({
        method: 'POST',
        url: `/api/farms/${farm.id}/planner/tasks`,
        payload: {
          title: 'Make a rain gauge',
          subject: 'Farm instrumentation',
          instrumentKind: 'rain-gauge',
          placeLabel: 'Lower field',
          planTitle: 'Instrument the farm',
          planGoal: 'Make farm change observable.',
          instructionAudioUri: `/api/media/${instructionRecordingId}`,
          instructionRecordingId,
          reportPromptAudioUri: `/api/media/${reportPromptRecordingId}`,
          reportPromptRecordingId,
          minimumPhotos: 2,
          markerRequired: false,
          performerRequired: true,
        },
      })
    ).json();
    const capturedAt = new Date().toISOString();
    const submissionId = crypto.randomUUID();
    await app.inject({
      method: 'POST',
      url: `/api/farms/${farm.id}/sync`,
      payload: {
        submissions: [
          {
            id: submissionId,
            kind: 'assigned',
            taskId: task.id,
            assignmentSnapshot: task,
            farmId: farm.id,
            placeId: task.placeId,
            placeLabel: task.placeLabel,
            markerId: null,
            markerLabel: null,
            operatorLabel: farmPayload.operatorLabel,
            actualPerformer: 'Farm operator',
            media: [
              {
                id: crypto.randomUUID(),
                kind: 'voice',
                uri: `/api/media/${crypto.randomUUID()}`,
                capturedAt,
                placeId: task.placeId,
                markerLabel: null,
              },
              ...[1, 2].map(() => ({
                id: crypto.randomUUID(),
                kind: 'photo',
                uri: `/api/media/${crypto.randomUUID()}`,
                capturedAt,
                placeId: task.placeId,
                markerLabel: null,
              })),
            ],
            capturedAt,
            syncState: 'pending',
          },
        ],
      },
    });
    await app.inject({
      method: 'POST',
      url: `/api/farms/${farm.id}/planner/tasks/${task.id}/transcription`,
    });
    await app.inject({
      method: 'POST',
      url: `/api/farms/${farm.id}/submissions/${submissionId}/transcription/confirm`,
      payload: { confirmedText: 'The rain gauge is installed.', confirmedBy: 'Kelton' },
    });
    await app.inject({
      method: 'POST',
      url: `/api/farms/${farm.id}/submissions/${submissionId}/complete-review`,
      payload: { confirmedText: 'The rain gauge is installed.', confirmedBy: 'Kelton' },
    });

    const first = await app.inject({
      method: 'POST',
      url: `/api/farms/${farm.id}/planner/suggestions/ensure`,
    });
    const second = await app.inject({
      method: 'POST',
      url: `/api/farms/${farm.id}/planner/suggestions/ensure`,
    });
    expect(first.json()).toEqual([]);
    expect(second.json()).toEqual([]);
    const work = (await app.inject({ method: 'GET', url: `/api/farms/${farm.id}/work` })).json();
    expect(work.plannerSuggestionContextKey).toContain(`instruments:${task.id}`);
    await app.close();
  });

  it('persists and hydrates the complete planner onboarding setup with version checks', async () => {
    const app = createApp();
    const setup = {
      planner: 'Mwaya',
      operator: 'Family operator',
      operatorLanguage: 'Chichewa',
      farm: 'Maone family piggery',
      location: 'Maone, Limbe',
      useLocation: false,
      water: ['Manual'],
      date: '2026-09-01',
      crops: [],
      livestock: [{ type: 'Pigs', identifier: 'Family piggery' }],
      goal: 'Establish a reliable piggery baseline',
      places: ['Pig pens'],
    };
    const farm = (
      await app.inject({ method: 'POST', url: '/api/farms', payload: farmPayload })
    ).json();
    const created = await app.inject({
      method: 'PUT',
      url: `/api/farms/${farm.id}/setup`,
      headers: { 'if-none-match': '*' },
      payload: setup,
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({ ...setup, version: 1 });
    expect(created.headers.etag).toBe('"1"');

    const hydrated = await app.inject({
      method: 'GET',
      url: `/api/farms/${farm.id}/setup`,
    });
    expect(hydrated.statusCode).toBe(200);
    expect(hydrated.json()).toEqual(created.json());

    const updated = await app.inject({
      method: 'PUT',
      url: `/api/farms/${farm.id}/setup`,
      headers: { 'if-match': '"1"' },
      payload: { ...setup, goal: 'Improve water and feed consistency' },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({
      version: 2,
      goal: 'Improve water and feed consistency',
    });

    const stale = await app.inject({
      method: 'PUT',
      url: `/api/farms/${farm.id}/setup`,
      headers: { 'if-match': '"1"' },
      payload: setup,
    });
    expect(stale.statusCode).toBe(409);

    const missingPrecondition = await app.inject({
      method: 'PUT',
      url: `/api/farms/${farm.id}/setup`,
      payload: setup,
    });
    expect(missingPrecondition.statusCode).toBe(428);
  });

  it('allows farm production to change from crops to livestock only', async () => {
    const app = createApp();
    const farm = (
      await app.inject({ method: 'POST', url: '/api/farms', payload: farmPayload })
    ).json();
    const setup = {
      planner: 'Mwaya',
      operator: 'Farm operator',
      operatorLanguage: 'Chichewa',
      farm: 'Pilot farm',
      location: 'Malawi',
      useLocation: false,
      water: ['Rain-fed'],
      date: '2026-09-02',
      crops: ['Maize'],
      livestock: [],
      goal: 'Establish the pilot',
      places: ['Main area'],
    };
    await app.inject({
      method: 'PUT',
      url: `/api/farms/${farm.id}/setup`,
      headers: { 'if-none-match': '*' },
      payload: setup,
    });
    const changed = await app.inject({
      method: 'PUT',
      url: `/api/farms/${farm.id}/setup`,
      headers: { 'if-match': '"1"' },
      payload: {
        ...setup,
        crops: [''],
        livestock: [{ type: 'Pigs', identifier: 'Family piggery' }],
      },
    });

    expect(changed.statusCode).toBe(200);
    expect(changed.json()).toMatchObject({
      crops: [],
      livestock: [{ type: 'Pigs', identifier: 'Family piggery' }],
      version: 2,
    });
    await app.close();
  });

  it('creates progressive context and records correction reasons with stale-write protection', async () => {
    const app = createApp();
    let farm = (
      await app.inject({ method: 'POST', url: '/api/farms', payload: farmPayload })
    ).json();
    expect(farm.readiness.goalsReady).toBe(false);
    farm = (
      await app.inject({
        method: 'POST',
        url: `/api/farms/${farm.id}/places`,
        payload: {
          expectedVersion: farm.version,
          localName: 'Boundary',
          shortCode: 'BF',
          placeType: 'field',
        },
      })
    ).json();
    const identifier = farm.places[0].identifiers[0];
    const corrected = await app.inject({
      method: 'POST',
      url: `/api/farms/${farm.id}/corrections`,
      payload: {
        entityType: 'place_identifier',
        entityId: identifier.id,
        field: 'value',
        newValue: 'Boundary Field',
        reasonCode: 'incorrect',
        expectedVersion: farm.version,
      },
    });
    expect(corrected.statusCode).toBe(200);
    const history = await app.inject({ method: 'GET', url: `/api/farms/${farm.id}/corrections` });
    expect(history.json()[0].reasonCode).toBe('incorrect');
    const stale = await app.inject({
      method: 'POST',
      url: `/api/farms/${farm.id}/corrections`,
      payload: {
        entityType: 'farm',
        entityId: farm.id,
        field: 'name',
        newValue: 'Old write',
        reasonCode: 'other',
        expectedVersion: farm.version,
      },
    });
    expect(stale.statusCode).toBe(409);
  });

  it('keeps AI plans draft until explicitly approved', async () => {
    const app = createApp();
    const farm = (
      await app.inject({ method: 'POST', url: '/api/farms', payload: farmPayload })
    ).json();
    const created = await app.inject({
      method: 'POST',
      url: `/api/farms/${farm.id}/plans`,
      payload: {
        goalStatement: 'Observe the crop',
        season: '2026/27',
        title: 'AI plan',
        actions: ['Collect voice and photos'],
        source: 'ai_suggested',
        provenance: ['farm-profile-v1'],
      },
    });
    expect(created.json().status).toBe('draft');
    expect(created.json().approvedAt).toBeNull();
    const approved = await app.inject({
      method: 'POST',
      url: `/api/farms/${farm.id}/plans/${created.json().id}/approve`,
      payload: {},
    });
    expect(approved.json().status).toBe('approved');
    expect(approved.json().approvedAt).toBeTruthy();
  });

  it('freezes source IDs, requires voice and photos, and synchronizes idempotently', async () => {
    const { app, farm, placeId, marker, plan, task } = await prepared();
    expect(task).toMatchObject({ planId: plan.id, placeId, markerRequired: true });
    const at = new Date().toISOString();
    const media = [
      {
        id: '30000000-0000-4000-8000-000000000011',
        kind: 'voice',
        uri: 'media://voice',
        capturedAt: at,
        placeId,
        markerLabel: marker.label,
      },
      {
        id: '30000000-0000-4000-8000-000000000012',
        kind: 'photo',
        uri: 'media://photo',
        capturedAt: at,
        placeId,
        markerLabel: marker.label,
      },
    ];
    const submission = {
      id: '30000000-0000-4000-8000-000000000003',
      kind: 'assigned',
      taskId: task.id,
      assignmentSnapshot: task,
      farmId: farm.id,
      placeId,
      placeLabel: 'Munda wa Pansi',
      markerId: marker.id,
      markerLabel: marker.label,
      operatorLabel: 'Muhammad — operator',
      actualPerformer: 'Seasonal hands',
      media,
      capturedAt: at,
      syncState: 'pending',
    };
    const first = await app.inject({
      method: 'POST',
      url: `/api/farms/${farm.id}/sync`,
      payload: { submissions: [submission] },
    });
    const second = await app.inject({
      method: 'POST',
      url: `/api/farms/${farm.id}/sync`,
      payload: { submissions: [submission] },
    });
    expect(first.json().acknowledged).toEqual([submission.id]);
    expect(second.json().acknowledged).toEqual([submission.id]);
    const work = await app.inject({ method: 'GET', url: `/api/farms/${farm.id}/work` });
    expect(work.json().submissions).toHaveLength(1);
  });

  it('accepts unplanned reality for planner review', async () => {
    const { app, farm, placeId, marker } = await prepared();
    const at = new Date().toISOString();
    const report = {
      id: '30000000-0000-4000-8000-000000000020',
      kind: 'unplanned',
      taskId: null,
      assignmentSnapshot: null,
      farmId: farm.id,
      placeId,
      placeLabel: 'Munda wa Pansi',
      markerId: marker.id,
      markerLabel: marker.label,
      operatorLabel: 'Muhammad — operator',
      actualPerformer: 'Muhammad',
      media: [
        {
          id: '30000000-0000-4000-8000-000000000021',
          kind: 'voice',
          uri: 'media://voice',
          capturedAt: at,
          placeId,
          markerLabel: marker.label,
        },
        {
          id: '30000000-0000-4000-8000-000000000022',
          kind: 'photo',
          uri: 'media://photo',
          capturedAt: at,
          placeId,
          markerLabel: marker.label,
        },
      ],
      capturedAt: at,
      syncState: 'pending',
    };
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/farms/${farm.id}/sync`,
          payload: { submissions: [report] },
        })
      ).statusCode,
    ).toBe(200);
    const work = await app.inject({ method: 'GET', url: `/api/farms/${farm.id}/work` });
    expect(work.json().submissions).toContainEqual(
      expect.objectContaining({ id: report.id, kind: 'unplanned' }),
    );
  });

  it('injects a development observation through the real sync and review state', async () => {
    const { app, farm } = await prepared();
    const response = await app.inject({
      method: 'POST',
      url: `/api/farms/${farm.id}/testing/observations`,
      payload: {
        placeLabel: 'Munda wa Pansi',
        actualPerformer: 'Test seasonal hand',
        machineText: 'The pigeon pea leaves have yellow spots.',
      },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      submission: {
        kind: 'unplanned',
        placeLabel: 'Munda wa Pansi',
        actualPerformer: 'Test seasonal hand',
        syncState: 'acknowledged',
      },
      transcription: {
        machineText: 'The pigeon pea leaves have yellow spots.',
        provider: 'munda-development-fixture',
        confirmedText: null,
      },
    });
    const state = (await app.inject({ method: 'GET', url: `/api/farms/${farm.id}/work` })).json();
    expect(state.submissions).toContainEqual(
      expect.objectContaining({ id: response.json().submission.id, kind: 'unplanned' }),
    );
    await app.close();
  });

  it('accepts a reviewer transcript when automatic transcription is unavailable', async () => {
    const { app, farm, task, placeId, marker } = await prepared();
    const capturedAt = new Date().toISOString();
    const submissionId = crypto.randomUUID();
    const synced = await app.inject({
      method: 'POST',
      url: `/api/farms/${farm.id}/sync`,
      payload: {
        submissions: [
          {
            id: submissionId,
            kind: 'assigned',
            taskId: task.id,
            assignmentSnapshot: task,
            farmId: farm.id,
            placeId,
            placeLabel: task.placeLabel,
            markerId: marker.id,
            markerLabel: marker.label,
            operatorLabel: farm.operatorLabel,
            actualPerformer: 'Seasonal hand',
            media: [
              {
                id: crypto.randomUUID(),
                kind: 'voice',
                uri: 'media://manual-transcription-test-voice',
                capturedAt,
                placeId,
                markerLabel: marker.label,
              },
              {
                id: crypto.randomUUID(),
                kind: 'photo',
                uri: 'media://manual-transcription-test-photo',
                capturedAt,
                placeId,
                markerLabel: marker.label,
              },
            ],
            capturedAt,
            syncState: 'pending',
          },
        ],
      },
    });
    expect(synced.statusCode).toBe(200);

    const manuallyTranscribed = await app.inject({
      method: 'POST',
      url: `/api/farms/${farm.id}/submissions/${submissionId}/transcription/manual`,
      payload: {
        transcriptText: 'The reviewer entered this after listening to the recording.',
        transcribedBy: 'Kelton',
      },
    });

    expect(manuallyTranscribed.statusCode).toBe(201);
    expect(manuallyTranscribed.json()).toMatchObject({
      machineText: 'The reviewer entered this after listening to the recording.',
      provider: 'human-reviewer',
      model: 'manual-entry',
      transcribedBy: 'Kelton',
      confirmedText: null,
    });
    await app.close();
  });

  it('exports the confirmed observation and its evidence as a PDF record', async () => {
    const { app, farm } = await prepared();
    const injected = await app.inject({
      method: 'POST',
      url: `/api/farms/${farm.id}/testing/observations`,
      payload: {
        placeLabel: 'Munda wa Pansi',
        actualPerformer: 'Test seasonal hand',
        machineText: 'Pigeon pea leaves have yellow spots near the field edge.',
      },
    });
    const submissionId = injected.json().submission.id;
    await app.inject({
      method: 'POST',
      url: `/api/farms/${farm.id}/submissions/${submissionId}/complete-review`,
      payload: {
        confirmedText: 'Pigeon pea leaves have yellow spots near the field edge.',
        confirmedBy: 'Kelton',
      },
    });

    const exported = await app.inject({
      method: 'GET',
      url: `/api/farms/${farm.id}/submissions/${submissionId}/export.pdf`,
    });

    expect(exported.statusCode).toBe(200);
    expect(exported.headers['content-type']).toContain('application/pdf');
    expect(exported.rawPayload.byteLength).toBeGreaterThan(1000);
    await app.close();
  });
});
