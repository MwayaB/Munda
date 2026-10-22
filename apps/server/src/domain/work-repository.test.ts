import { describe, expect, it } from 'vitest';
import { weatherFarmFixture } from './weather-linking.fixtures.js';
import { WorkRepository } from './work-repository.js';
import { hasUnpreparedSuggestionTasks } from '@munda/contracts';

const farmId = '10000000-0000-4000-8000-000000000001';
const placeId = '20000000-0000-4000-8000-000000000001';

function taskInput(overrides: Record<string, unknown> = {}) {
  return {
    planId: null,
    planTitle: null,
    title: 'Check the field',
    subject: 'Farm generally',
    instrumentKind: null,
    dueDate: null,
    placeId,
    placeLabel: 'Lower field',
    instructionAudioUri: 'media://instruction',
    instructionRecordingId: '30000000-0000-4000-8000-000000000001',
    reportPromptAudioUri: 'media://prompt',
    reportPromptRecordingId: '30000000-0000-4000-8000-000000000002',
    minimumPhotos: 1,
    markerRequired: false,
    performerRequired: true,
    origin: 'manual' as const,
    suggestionId: null,
    provenance: [],
    ...overrides,
  };
}

describe('WorkRepository reconciliation invariants', () => {
  it('uses persisted suggestion decisions and standalone approval for built-in instruments', async () => {
    const work = new WorkRepository('');
    await work.ensureInstrumentSuggestion(farmId, { livestock: [{ type: 'pigs' }], crops: [] });
    await work.ensureInstrumentSuggestion(farmId, { livestock: [{ type: 'pigs' }], crops: [] });
    const state = await work.get(farmId);
    expect(state.plannerSuggestions).toHaveLength(1);
    const suggestion = state.plannerSuggestions[0]!;
    expect(suggestion.tasks?.some((task) => task.instrumentKind === 'feed-measure')).toBe(true);
    expect(suggestion.tasks?.every((task) => task.sources?.[0]?.url)).toBe(true);
    const selected = suggestion.tasks![0]!;
    for (const task of suggestion.tasks!)
      await work.decideSuggestedTask(
        farmId,
        suggestion.id,
        task.id,
        task.id === selected.id ? 'accepted' : 'dismissed',
      );
    const draft = (await work.addPlannerTask(
      farmId,
      taskInput({
        origin: 'ai_suggested',
        suggestionId: suggestion.id,
        suggestionTaskId: selected.id,
        instrumentKind: selected.instrumentKind,
        provenance: suggestion.provenance,
      }),
    ))!;
    expect(draft.planId).toBeNull();
    expect(draft.status).toBe('draft');
    expect((await work.get(farmId)).plans).toHaveLength(0);
    expect((await work.approvePlannerTask(farmId, draft.id)).status).toBe('waiting_for_sync');
    await work.ensureInstrumentSuggestion(farmId, { crops: ['maize'] });
    expect((await work.get(farmId)).plannerSuggestions).toHaveLength(1);
  });
  it('keeps planner transcripts attached to their own recordings without changing audio', async () => {
    const work = new WorkRepository('');
    const task = (await work.addPlannerTask(farmId, taskInput()))!;
    const transcript = {
      id: '70000000-0000-4000-8000-000000000001',
      sourceAudioUri: task.instructionAudioUri,
      sourceLanguage: 'Chichewa',
      outputLanguage: 'English',
      machineText: 'Inspect the marker',
      provider: 'human-planner',
      model: 'manual',
      createdAt: new Date().toISOString(),
      confirmedText: 'Inspect the marker',
      confirmedBy: 'Kelton',
      confirmedAt: new Date().toISOString(),
    };
    await work.savePlannerVoiceTranscript(farmId, task.id, 'instructions', transcript);
    await expect(
      work.savePlannerVoiceTranscript(farmId, task.id, 'evidence', transcript),
    ).rejects.toThrow(/current recording/);
    const saved = (await work.get(farmId)).plannerTasks[0]!;
    expect(saved.voiceTranscripts?.instructions?.confirmedText).toBe('Inspect the marker');
    expect(saved.voiceTranscripts?.evidence).toBeUndefined();
    expect(saved.instructionAudioUri).toBe(task.instructionAudioUri);
    expect(saved.reportPromptAudioUri).toBe(task.reportPromptAudioUri);
  });
  it.each([1, 3])('creates no plan when one of %i proposals is accepted', async (count) => {
    const work = new WorkRepository('');
    const suggestion = await work.storeReviewSuggestion(farmId, {
      planTitle: 'Restore the marker',
      goalStatement: 'Make the place identifiable again',
      title: 'Restore the marker',
      reason: 'The intact marker fell over',
      trigger: 'Next visit',
      instrumentKind: null,
      suggestedPlace: 'Lower field',
      reportPrompt: 'Photograph and describe the restored marker',
      provenance: ['confirmed-submission:40000000-0000-4000-8000-000000000001'],
      tasks: Array.from({ length: count }, (_, i) => ({
        id: String(i),
        title: 'Restore marker',
        uncertainty: 'Can the marker be restored?',
        reportPrompt: 'Photograph the restored marker',
        trigger: 'Next visit',
        suggestedPlace: 'Lower field',
        dependsOn: [],
        decision: 'undecided',
        taskId: null,
      })),
    });
    for (let i = 0; i < count; i++)
      await work.decideSuggestedTask(
        farmId,
        suggestion.id,
        String(i),
        i === 0 ? 'accepted' : 'dismissed',
      );
    const task = await work.addPlannerTask(
      farmId,
      taskInput({
        origin: 'ai_suggested',
        suggestionId: suggestion.id,
        suggestionTaskId: '0',
        provenance: suggestion.provenance,
        planTitle: 'Do not create this wrapper',
      }),
    );
    expect(task?.planId).toBeNull();
    expect(task?.decisionPurpose).toContain('Make the place identifiable again');
    expect(task?.decisionPurpose).toContain('Can the marker be restored?');
    expect((await work.get(farmId)).plans).toHaveLength(0);
  });

  it('retains remaining proposed tasks and enforces acceptance and dependencies in memory', async () => {
    const work = new WorkRepository('');
    const proposedTask = {
      id: 'extent',
      title: 'Check extent',
      uncertainty: 'Extent is unknown',
      reportPrompt: 'Describe extent and photograph affected plants',
      trigger: 'Next visit',
      suggestedPlace: 'Lower field',
      dependsOn: [],
      decision: 'undecided' as const,
      taskId: null,
    };
    const suggestion = await work.storeReviewSuggestion(farmId, {
      planTitle: 'Understand spotting',
      goalStatement: 'Establish extent and progression',
      title: proposedTask.title,
      reason: 'Spotting was reported',
      trigger: 'Next visit',
      instrumentKind: null,
      suggestedPlace: 'Lower field',
      reportPrompt: proposedTask.reportPrompt,
      provenance: ['confirmed-submission:40000000-0000-4000-8000-000000000001'],
      tasks: [proposedTask, { ...proposedTask, id: 'progression', dependsOn: ['extent'] }],
    });
    const input = (id: string) =>
      taskInput({
        origin: 'ai_suggested',
        suggestionId: suggestion.id,
        suggestionTaskId: id,
        provenance: suggestion.provenance,
      });
    await expect(work.addPlannerTask(farmId, input('extent'))).rejects.toThrow();
    await work.decideSuggestedTask(farmId, suggestion.id, 'extent', 'accepted');
    await expect(work.addPlannerTask(farmId, input('extent'))).rejects.toThrow(
      /every proposed task/,
    );
    await work.decideSuggestedTask(farmId, suggestion.id, 'progression', 'accepted');
    const first = await work.addPlannerTask(farmId, input('extent'));
    expect(first?.status).toBe('draft');
    let state = await work.get(farmId);
    expect(hasUnpreparedSuggestionTasks(state.plannerSuggestions[0]!, state.plannerTasks)).toBe(
      true,
    );
    await expect(work.addPlannerTask(farmId, input('extent'))).rejects.toThrow();
    await expect(
      work.decideSuggestedTask(farmId, suggestion.id, 'progression', 'dismissed'),
    ).rejects.toThrow(/final/);
    const second = await work.addPlannerTask(farmId, input('progression'));
    await expect(work.approvePlannerTask(farmId, second!.id)).rejects.toThrow();
    state = await work.get(farmId);
    expect(hasUnpreparedSuggestionTasks(state.plannerSuggestions[0]!, state.plannerTasks)).toBe(
      false,
    );
    expect(state.plannerTasks.every((task) => task.status === 'draft')).toBe(true);
    expect(state.plans).toHaveLength(1);
    expect(first?.planId).toBe(second?.planId);
  });

  it('saves suggestion acceptance with its task draft and requires separate approval', async () => {
    const work = new WorkRepository('');
    const [suggestion] = await work.storePlannerSuggestions(farmId, 'context-v1', [
      {
        planTitle: 'Check field condition',
        title: 'Inspect the lower field',
        reason: 'Confirmed evidence warrants a closer check.',
        trigger: 'After the reviewed report',
        instrumentKind: null,
        suggestedPlace: 'Lower field',
        reportPrompt: 'Describe what is visible.',
        provenance: [
          'farm-profile-v1',
          'confirmed-submission:40000000-0000-4000-8000-000000000001',
        ],
      },
    ]);
    if (!suggestion) throw new Error('Expected a stored suggestion');
    await expect(
      work.addPlannerTask(
        farmId,
        taskInput({
          origin: 'ai_suggested',
          suggestionId: '40000000-0000-4000-8000-000000000099',
          provenance: suggestion.provenance,
        }),
      ),
    ).rejects.toThrow(/available suggestion/i);

    expect((await work.get(farmId)).plannerSuggestions[0]?.status).toBe('awaiting_review');
    const task = await work.addPlannerTask(
      farmId,
      taskInput({
        title: suggestion.title,
        origin: 'ai_suggested',
        suggestionId: suggestion.id,
        provenance: suggestion.provenance,
      }),
    );
    if (!task) throw new Error('Expected a drafted task');
    expect(task.status).toBe('draft');
    expect((await work.get(farmId)).plannerSuggestions[0]?.status).toBe('saved');
    await expect(
      work.addPlannerTask(
        farmId,
        taskInput({
          origin: 'ai_suggested',
          suggestionId: suggestion.id,
          provenance: suggestion.provenance,
        }),
      ),
    ).rejects.toThrow(/already exists/i);
    expect(task.planId).toBeNull();
    expect((await work.get(farmId)).plans).toHaveLength(0);

    const approved = await work.approvePlannerTask(farmId, task.id);
    expect(approved.status).toBe('waiting_for_sync');
    expect((await work.get(farmId)).plans).toHaveLength(0);
  });

  it('makes concurrent aggregate writes report an explicit conflict', async () => {
    const work = new WorkRepository('');
    const writes = await Promise.allSettled([
      work.addPlannerNotice(farmId, {
        title: 'First',
        context: '',
        audioUri: 'media://first',
        recordingId: '30000000-0000-4000-8000-000000000003',
      }),
      work.addPlannerNotice(farmId, {
        title: 'Second',
        context: '',
        audioUri: 'media://second',
        recordingId: '30000000-0000-4000-8000-000000000004',
      }),
    ]);
    expect(writes.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(writes.filter((result) => result.status === 'rejected')).toHaveLength(1);
  });

  it('deduplicates command IDs and returns an ordered cursor feed', async () => {
    const work = new WorkRepository('');
    const task = await work.addPlannerTask(farmId, taskInput());
    if (!task) throw new Error('Expected a planner task');
    const deviceId = '50000000-0000-4000-8000-000000000001';
    const commandId = '60000000-0000-4000-8000-000000000001';
    const request = {
      protocolVersion: 1 as const,
      deviceId,
      cursor: 0,
      limit: 100,
      commands: [
        {
          commandId,
          commandType: 'acknowledge_task' as const,
          payload: { id: task.id },
          occurredAt: new Date().toISOString(),
        },
      ],
      submissions: [],
      acknowledgedPlannerTaskIds: [],
      heardPlannerNoticeIds: [],
      heardPlannerInsightIds: [],
      acknowledgedEvidenceRequestIds: [],
    };
    const first = await work.sync(farmId, request);
    expect(first).toMatchObject({
      protocolVersion: 1,
      processedCommandIds: [commandId],
      rejectedOperations: [],
      hasMore: false,
    });
    expect(first.changes.map((change) => change.cursor)).toEqual(
      [...first.changes.map((change) => change.cursor)].sort((a, b) => a - b),
    );
    const retry = await work.sync(farmId, { ...request, cursor: first.nextCursor });
    expect(retry.processedCommandIds).toEqual([commandId]);
    expect(retry.changes).toEqual([]);
  });

  it('persists forecast snapshots and links applicable weather at review', async () => {
    const work = new WorkRepository('');
    const date = new Date().toISOString().slice(0, 10);
    const forecast = {
      location: { label: 'Farm', latitude: -15, longitude: 35, timezone: 'Africa/Blantyre' },
      days: Array.from({ length: 5 }, (_, index) => ({
        date: new Date(Date.now() + index * 86_400_000).toISOString().slice(0, 10),
        temperatureMaxC: 28,
        temperatureMinC: 18,
        precipitationProbabilityPercent: 30,
        precipitationMm: 2,
        weatherCode: 61,
        condition: 'Rain',
      })),
      source: {
        provider: 'Open-Meteo' as const,
        model: 'Best match',
        retrievedAt: `${date}T06:00:00.000Z`,
      },
    };
    const snapshot = await work.addWeatherSnapshot(farmId, forecast);
    const submissionId = '70000000-0000-4000-8000-000000000001';
    const voiceUri = 'media://voice';
    await work.sync(farmId, {
      protocolVersion: 1,
      cursor: 0,
      limit: 100,
      commands: [],
      submissions: [
        {
          id: submissionId,
          kind: 'unplanned',
          taskId: null,
          assignmentSnapshot: null,
          farmId,
          placeId,
          placeLabel: 'Lower field',
          markerId: null,
          markerLabel: null,
          operatorLabel: 'Operator',
          actualPerformer: 'Operator',
          media: [
            {
              id: '71000000-0000-4000-8000-000000000001',
              kind: 'voice',
              uri: voiceUri,
              capturedAt: `${date}T08:00:00.000Z`,
              placeId,
              markerLabel: null,
            },
            {
              id: '71000000-0000-4000-8000-000000000002',
              kind: 'photo',
              uri: 'media://photo',
              capturedAt: `${date}T08:00:00.000Z`,
              placeId,
              markerLabel: null,
            },
          ],
          capturedAt: `${date}T08:00:00.000Z`,
          syncState: 'pending',
        },
      ],
      acknowledgedPlannerTaskIds: [],
      heardPlannerNoticeIds: [],
      heardPlannerInsightIds: [],
      acknowledgedEvidenceRequestIds: [],
    });
    const transcription = await work.recordSubmissionTranscription(farmId, submissionId, {
      sourceAudioUri: voiceUri,
      sourceLanguage: 'ny',
      outputLanguage: 'en',
      machineText: 'It rained.',
      provider: 'test',
      model: 'test',
    });
    await work.confirmSubmissionTranscription(farmId, submissionId, {
      confirmedText: transcription.machineText,
      confirmedBy: 'Planner',
    });
    await work.completeReviewedSubmission(
      farmId,
      submissionId,
      undefined,
      weatherFarmFixture(farmId, placeId),
    );
    expect(await work.reportById(farmId, submissionId)).toMatchObject({
      weatherSnapshotId: snapshot.id,
    });
    const drySubmissionId = '70000000-0000-4000-8000-000000000099';
    await work.sync(farmId, {
      protocolVersion: 1,
      cursor: 0,
      limit: 100,
      commands: [],
      submissions: [
        {
          id: drySubmissionId,
          kind: 'unplanned',
          taskId: null,
          assignmentSnapshot: null,
          farmId,
          placeId,
          placeLabel: 'Lower field',
          markerId: null,
          markerLabel: null,
          operatorLabel: 'Operator',
          actualPerformer: 'Operator',
          media: [
            {
              id: '71000000-0000-4000-8000-000000000099',
              kind: 'voice',
              uri: 'media://dry-voice',
              capturedAt: `${date}T09:00:00.000Z`,
              placeId,
              markerLabel: null,
            },
            {
              id: '72000000-0000-4000-8000-000000000099',
              kind: 'photo',
              uri: 'media://dry-photo',
              capturedAt: `${date}T09:00:00.000Z`,
              placeId,
              markerLabel: null,
            },
          ],
          capturedAt: `${date}T09:00:00.000Z`,
          syncState: 'pending',
        },
      ],
      acknowledgedPlannerTaskIds: [],
      heardPlannerNoticeIds: [],
      heardPlannerInsightIds: [],
      acknowledgedEvidenceRequestIds: [],
    });
    const dryTranscription = await work.recordSubmissionTranscription(farmId, drySubmissionId, {
      sourceAudioUri: 'media://dry-voice',
      sourceLanguage: 'ny',
      outputLanguage: 'en',
      machineText: 'The pigeon peas emerged evenly.',
      provider: 'test',
      model: 'test',
    });
    await work.confirmSubmissionTranscription(farmId, drySubmissionId, {
      confirmedText: dryTranscription.machineText,
      confirmedBy: 'Planner',
    });
    await work.completeReviewedSubmission(
      farmId,
      drySubmissionId,
      undefined,
      weatherFarmFixture(farmId, placeId),
    );
    expect(await work.reportById(farmId, drySubmissionId)).toMatchObject({
      weatherSnapshotId: null,
    });
    expect((await work.get(farmId)).weatherSnapshots).toHaveLength(1);
  });
});
