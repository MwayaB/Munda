import type { Task } from '../../app/types.js';
import { localDateInputValue } from '../onboarding/date.js';

export function isTaskOverdue(task: Task, today = localDateInputValue()) {
  return Boolean(task.dueDate && task.status !== 'completed' && task.dueDate < today);
}

export function taskDueDateCopy(task: Task, today = localDateInputValue()) {
  if (!task.dueDate) return null;
  const label = new Intl.DateTimeFormat(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${task.dueDate}T00:00:00Z`));
  if (task.status === 'completed') return `Due ${label}`;
  if (task.dueDate < today) return `Overdue since ${label}`;
  if (task.dueDate === today) return 'Due today';
  return `Due ${label}`;
}
