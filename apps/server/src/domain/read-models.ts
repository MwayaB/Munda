import type { PlannerTask, WorkState } from '@munda/contracts';
import {
  buildFollowUpSuggestionContext,
  buildInstrumentPlanSuggestionContext,
  buildPlanCompletionInsightContext,
} from '../ai/context.js';
import type { FarmRepository } from './farm-repository.js';
import type { PlannerSetupRepository } from './planner-setup-repository.js';
import type { WorkRepository } from './work-repository.js';

export type ReviewQueueItem = {
  submission: WorkState['submissions'][number];
  task: PlannerTask | null;
  origin: 'assigned_task' | 'unplanned_reality';
};

/**
 * Purpose-specific read boundary. The current adapter hydrates the legacy aggregate, but callers
 * no longer depend on that storage shape. The PostgreSQL adapter can replace each method with a
 * targeted query while preserving these projections.
 */
export class FarmReadModels {
  constructor(
    private readonly farms: FarmRepository,
    private readonly setups: PlannerSetupRepository,
    private readonly work: WorkRepository,
  ) {}

  async reviewQueue(farmId: string): Promise<ReviewQueueItem[]> {
    const state = await this.work.get(farmId);
    const reviewed = new Set(state.reviews.map((review) => review.submissionId));
    return state.submissions
      .filter((submission) => !reviewed.has(submission.id))
      .map((submission) => {
        const task = submission.taskId
          ? (state.plannerTasks.find((candidate) => candidate.id === submission.taskId) ?? null)
          : null;
        return {
          submission,
          task,
          origin: task ? ('assigned_task' as const) : ('unplanned_reality' as const),
        };
      })
      .sort((left, right) => right.submission.capturedAt.localeCompare(left.submission.capturedAt));
  }

  async instrumentSuggestionContext(farmId: string) {
    const [farm, setup, state] = await Promise.all([
      this.farms.get(farmId),
      this.setups.get(farmId),
      this.work.get(farmId),
    ]);
    return buildInstrumentPlanSuggestionContext(farm, state, setup);
  }

  async followUpSuggestionContext(farmId: string, submissionId: string) {
    const [farm, evidence] = await Promise.all([
      this.farms.get(farmId),
      this.work.followUpEvidence(farmId, submissionId),
    ]);
    return evidence
      ? buildFollowUpSuggestionContext(farm, evidence.submission, evidence.related)
      : null;
  }

  async planCompletionInsightContext(farmId: string, planId: string) {
    const [farm, state] = await Promise.all([this.farms.get(farmId), this.work.get(farmId)]);
    const plan = state.plans.find((candidate) => candidate.id === planId);
    if (!plan) throw new Error('Plan not found');
    const tasks = state.plannerTasks.filter((task) => task.planId === planId);
    const taskIds = new Set(tasks.map((task) => task.id));
    const submissions = state.submissions.filter(
      (submission) => submission.taskId && taskIds.has(submission.taskId),
    );
    return buildPlanCompletionInsightContext(farm, plan, tasks, submissions);
  }
}
