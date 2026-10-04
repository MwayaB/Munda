import { describe, expect, it } from 'vitest';
import type { Task } from '../../src/app/types.js';
import { isTaskOverdue, taskDueDateCopy } from '../../src/features/tasks/due-date.js';

const task = (dueDate?: string, status: Task['status'] = 'in_field'): Task => ({
  id: 'task-1',
  title: 'Check the field',
  place: 'Lower field',
  status,
  dueDate,
});

describe('task due dates', () => {
  it('only marks incomplete tasks with a past due date as overdue', () => {
    expect(isTaskOverdue(task(undefined), '2026-09-02')).toBe(false);
    expect(isTaskOverdue(task('2026-09-01'), '2026-09-02')).toBe(true);
    expect(isTaskOverdue(task('2026-09-02'), '2026-09-02')).toBe(false);
    expect(isTaskOverdue(task('2026-09-01', 'completed'), '2026-09-02')).toBe(false);
  });

  it('distinguishes today, future and overdue copy', () => {
    expect(taskDueDateCopy(task('2026-09-02'), '2026-09-02')).toBe('Due today');
    expect(taskDueDateCopy(task('2026-09-01'), '2026-09-02')).toContain('Overdue since');
    expect(taskDueDateCopy(task('2026-09-03'), '2026-09-02')).toContain('Due');
  });
});
