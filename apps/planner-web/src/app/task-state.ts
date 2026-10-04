import type { Task } from './types.js';

const activeStatuses: Task['status'][] = ['waiting_for_sync', 'in_field', 'needs_review'];

export function isActiveTask(task: Task) {
  return activeStatuses.includes(task.status);
}

export function mergeActivatedTasks(current: Task[], activated: Task[]) {
  const tasks = new Map(current.map((task) => [task.id, task]));
  activated.forEach((task) => tasks.set(task.id, task));
  return [...tasks.values()];
}
