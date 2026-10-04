import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { MemoryFarmRepository } from './farm-repository.js';
import { MemoryPlannerSetupRepository } from './planner-setup-repository.js';
import { WorkRepository } from './work-repository.js';
import { FarmReadModels } from './read-models.js';
import type { LocalSubmission } from '@munda/contracts';

const voice = {
  id: randomUUID(),
  kind: 'voice' as const,
  uri: 'data:audio/wav;base64,AAAA',
  capturedAt: '2026-09-10T08:00:00.000Z',
  placeId: randomUUID(),
  markerLabel: null,
};

function unplanned(farmId: string): LocalSubmission {
  return {
    id: randomUUID(),
    kind: 'unplanned',
    taskId: null,
    assignmentSnapshot: null,
    farmId,
    placeId: voice.placeId,
    placeLabel: 'Farm house',
    markerId: null,
    markerLabel: null,
    operatorLabel: 'Operator',
    actualPerformer: 'Operator',
    media: [
      voice,
      { ...voice, id: randomUUID(), kind: 'photo', uri: 'data:image/jpeg;base64,AAAA' },
    ],
    capturedAt: voice.capturedAt,
    syncState: 'acknowledged',
    transcription: null,
    weatherSnapshotId: null,
  };
}

describe('FarmReadModels', () => {
  it('includes unplanned reality in the same review queue as assigned reports', async () => {
    const farms = new MemoryFarmRepository();
    const farm = await farms.create({
      name: 'Pilot farm',
      locality: 'Malawi',
      countryCode: 'MW',
      description: null,
      plannerLanguage: 'en',
      operatorLanguage: 'ny',
      plannerLabel: 'Planner',
      operatorLabel: 'Operator',
    });
    const work = new WorkRepository('');
    await work.sync(farm.id, {
      protocolVersion: 1,
      cursor: 0,
      limit: 100,
      commands: [],
      submissions: [unplanned(farm.id)],
      acknowledgedPlannerTaskIds: [],
      heardPlannerNoticeIds: [],
      heardPlannerInsightIds: [],
      acknowledgedEvidenceRequestIds: [],
    });
    const reads = new FarmReadModels(farms, new MemoryPlannerSetupRepository(), work);

    const queue = await reads.reviewQueue(farm.id);

    expect(queue).toHaveLength(1);
    expect(queue[0]).toMatchObject({ origin: 'unplanned_reality', task: null });
  });
});
