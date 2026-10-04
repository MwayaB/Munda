import { afterEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { TasksView } from '../../src/features/tasks/TasksView.js';
import type { Task } from '../../src/app/types.js';
import { needsInstructionReview } from '../../src/features/tasks/PlannerVoiceTranscript.js';

afterEach(() => vi.unstubAllGlobals());
it('keeps transcript checks separate from field-work status', () => {
  const task = {
    id: 'task',
    status: 'in_field',
    instructionAudio: 'audio:one',
    reportPromptAudio: 'audio:two',
  } as Task;
  expect(needsInstructionReview(task)).toBe(true);
  task.voiceTranscripts = {
    instructions: { confirmedAt: '2026-10-02T08:00:00Z' },
    evidence: { confirmedAt: '2026-10-02T08:00:00Z' },
  } as Task['voiceTranscripts'];
  expect(needsInstructionReview(task)).toBe(false);
  expect(task.status).toBe('in_field');
});
it('renders approval for standalone drafts', () => {
  vi.stubGlobal('localStorage', { getItem: () => null });
  const task = {
    id: 'task-1',
    title: 'Restore marker',
    status: 'draft',
    place: 'Lower field',
  } as Task;
  const html = renderToStaticMarkup(
    <TasksView
      tasks={[task]}
      observations={[]}
      farmId="farm-1"
      suggestions={[]}
      suggestionsLoading={false}
      suggestionsError=""
      prepareSuggestedTask={() => {}}
      removeSuggestion={() => {}}
      updateSuggestion={() => {}}
      approveDraft={async () => {}}
      openTask={() => {}}
    />,
  );
  expect(html).toContain('Standalone tasks');
  expect(html).toContain('Approve and send');
  expect(html).toContain('Check instruction transcripts');
  expect(html).not.toContain('<textarea');
});
