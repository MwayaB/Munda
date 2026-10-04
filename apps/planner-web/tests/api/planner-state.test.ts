import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkState } from '@munda/contracts';
import { getPlannerState } from '../../src/app/api.js';

afterEach(() => vi.unstubAllGlobals());

describe('planner state mapping', () => {
  it('surfaces an unplanned operator submission in the same review queue model as task reports', async () => {
    const farmId = '10000000-0000-4000-8000-000000000001';
    const submissionId = '20000000-0000-4000-8000-000000000001';
    const placeId = '30000000-0000-4000-8000-000000000001';
    const capturedAt = '2026-09-08T08:42:00.000Z';
    const work: WorkState = {
      sources: [],
      markers: [],
      plans: [],
      templates: [],
      assignments: [],
      plannerTasks: [],
      plannerNotices: [],
      plannerInsights: [],
      plannerEvidenceRequests: [],
      plannerSuggestions: [],
      plannerSuggestionContextKey: null,
      weatherSnapshots: [],
      reviews: [],
      submissions: [
        {
          id: submissionId,
          kind: 'unplanned',
          taskId: null,
          assignmentSnapshot: null,
          farmId,
          placeId,
          placeLabel: 'Piggery',
          markerId: null,
          markerLabel: null,
          operatorLabel: 'Operator',
          actualPerformer: 'Seasonal hand',
          media: [
            {
              id: '40000000-0000-4000-8000-000000000001',
              kind: 'voice',
              uri: '/api/media/voice',
              capturedAt,
              placeId,
              markerLabel: null,
            },
            {
              id: '40000000-0000-4000-8000-000000000002',
              kind: 'photo',
              uri: '/api/media/photo',
              capturedAt,
              placeId,
              markerLabel: null,
            },
          ],
          capturedAt,
          syncState: 'acknowledged',
          transcription: null,
          weatherSnapshotId: null,
        },
      ],
    };
    const reviewedSubmissionId = '20000000-0000-4000-8000-000000000002';
    work.submissions.push({
      ...structuredClone(work.submissions[0]),
      id: reviewedSubmissionId,
      transcription: {
        id: '50000000-0000-4000-8000-000000000001',
        sourceAudioUri: '/api/media/voice',
        sourceLanguage: 'ny',
        outputLanguage: 'en',
        machineText: 'Pigeon pea leaves have yellow spots.',
        provider: 'test',
        model: 'test',
        createdAt: capturedAt,
        confirmedText: 'The pigeon pea leaves have yellow spots near the field edge.',
        confirmedBy: 'Planner',
        confirmedAt: capturedAt,
      },
    });
    work.reviews.push({
      id: '60000000-0000-4000-8000-000000000001',
      farmId,
      submissionId: reviewedSubmissionId,
      evidenceSufficient: true,
      outcome: 'accepted',
      note: null,
      shared: false,
      feedbackAudioUri: null,
      reviewedAt: capturedAt,
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(work), { status: 200 })),
    );
    const state = await getPlannerState(farmId);
    expect(state.tasks).toContainEqual(
      expect.objectContaining({
        id: submissionId,
        submissionId,
        status: 'needs_review',
        reviewKind: 'operator_update',
        actualPerformer: 'Seasonal hand',
        reportCapturedAt: capturedAt,
        place: 'Piggery',
      }),
    );
    expect(state.tasks).not.toContainEqual(expect.objectContaining({ id: reviewedSubmissionId }));
    expect(state.farmHistory).toContainEqual(
      expect.objectContaining({
        submissionId: reviewedSubmissionId,
        kind: 'operator_update',
        title: 'Operator update',
        summary: 'The pigeon pea leaves have yellow spots near the field edge.',
        place: 'Piggery',
      }),
    );
    const suggestion = {
      id: '70000000-0000-4000-8000-000000000001',
      farmId,
      planTitle: 'Inspect affected plants',
      title: 'Check leaf spots',
      reason: 'Reviewed leaf spotting',
      trigger: 'After review',
      instrumentKind: null,
      suggestedPlace: 'Piggery',
      reportPrompt: 'Describe the affected plants',
      provenance: [`confirmed-submission:${reviewedSubmissionId}`],
      status: 'awaiting_review' as const,
      createdAt: capturedAt,
    };
    work.plannerSuggestions.push(suggestion);
    expect((await getPlannerState(farmId)).suggestions).toHaveLength(1);
    work.plannerSuggestions[0].status = 'saved';
    // Legacy acceptance without a task must remain recoverable on reload.
    expect((await getPlannerState(farmId)).suggestions).toHaveLength(1);
    work.plannerSuggestions[0].status = 'dismissed';
    expect((await getPlannerState(farmId)).suggestions).toHaveLength(0);
  });
});
