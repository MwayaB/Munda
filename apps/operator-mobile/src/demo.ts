import type { AssignedTask } from '@munda/contracts';

export const demoTask: AssignedTask = {
  id: '20000000-0000-4000-8000-000000000001',
  farmId: '20000000-0000-4000-8000-000000000002',
  templateId: '20000000-0000-4000-8000-000000000008',
  planId: '20000000-0000-4000-8000-000000000009',
  markerId: '20000000-0000-4000-8000-000000000010',
  title: 'Onani chimanga ku Munda wa Pansi',
  decisionPurpose: 'Kudziwa ngati ntchito yotsatira ikufunika.',
  placeId: '20000000-0000-4000-8000-000000000003',
  placeLabel: 'Munda wa Pansi',
  markerLabel: 'Chizindikiro MP-01',
  intendedPerformerLabel: 'Gulu la nyengo',
  instructionAudioUri: 'demo://human-recording-required',
  instructionRecordingId: '20000000-0000-4000-8000-000000000004',
  evidence: { minimumPhotos: 1, voiceRequired: true, markerRequired: true },
  assignedAt: new Date().toISOString(),
  snapshotVersion: 1,
};
