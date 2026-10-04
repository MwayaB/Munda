import pg from 'pg';
import type { PlannerSuggestion } from '@munda/contracts';
import type { WorkRepository } from '../domain/work-repository.js';
import type { FarmReadModels } from '../domain/read-models.js';
import { suggestFollowUpFromReview } from './provider.js';

/** One successful evaluation per reviewed observation, including a no-suggestion result. */
export class ReviewSuggestions {
  private completed = new Set<string>();
  private pending = new Map<string, Promise<PlannerSuggestion | null>>();
  private pool: pg.Pool | null;
  constructor(
    private work: WorkRepository,
    private reads: FarmReadModels,
    connection = process.env.DATABASE_URL ?? process.env.MUNDA_DATABASE_URL,
  ) {
    this.pool = connection ? new pg.Pool({ connectionString: connection }) : null;
  }
  async close() {
    await this.pool?.end();
  }
  evaluate(farmId: string, submissionId: string) {
    const key = `${farmId}:${submissionId}`;
    const pending = this.pending.get(key);
    if (pending) return pending;
    const run = this.run(farmId, submissionId, key).finally(() => this.pending.delete(key));
    this.pending.set(key, run);
    return run;
  }
  private async run(farmId: string, submissionId: string, key: string) {
    if (this.pool) {
      const eligibility = await this.pool.query(
        `SELECT
        EXISTS(SELECT 1 FROM reviews WHERE farm_id=$1 AND submission_id=$2 AND outcome='accepted') AS reviewed,
        EXISTS(SELECT 1 FROM provenance_links WHERE farm_id=$1 AND subject_type='suggestion' AND source_ref=$3) AS suggested`,
        [farmId, submissionId, `confirmed-submission:${submissionId}`],
      );
      if (!eligibility.rows[0]?.reviewed)
        throw new Error('Review the observation before requesting suggestions');
      if (eligibility.rows[0]?.suggested) return null;
    } else {
      const state = await this.work.get(farmId);
      if (
        !state.reviews.some(
          (review) => review.submissionId === submissionId && review.outcome === 'accepted',
        )
      )
        throw new Error('Review the observation before requesting suggestions');
      const existing = state.plannerSuggestions.find((item) =>
        item.provenance.includes(`confirmed-submission:${submissionId}`),
      );
      if (existing) return existing;
    }
    const recorded = this.pool
      ? await this.pool.query(
          'SELECT status FROM suggestion_evaluations WHERE farm_id=$1 AND submission_id=$2',
          [farmId, submissionId],
        )
      : null;
    if (this.completed.has(key) || recorded?.rows[0]?.status === 'completed') return null;
    try {
      const context = await this.reads.followUpSuggestionContext(farmId, submissionId);
      if (!context) throw new Error('Confirmed observation context is unavailable');
      const proposed = await suggestFollowUpFromReview(context);
      const result = proposed ? await this.work.storeReviewSuggestion(farmId, proposed) : null;
      await this.record(farmId, submissionId, 'completed');
      this.completed.add(key);
      return result;
    } catch (error) {
      await this.record(farmId, submissionId, 'failed');
      throw error;
    }
  }
  private async record(farmId: string, submissionId: string, status: string) {
    await this.pool?.query(
      `INSERT INTO suggestion_evaluations(farm_id,submission_id,status) VALUES($1,$2,$3)
      ON CONFLICT(farm_id,submission_id) DO UPDATE SET status=EXCLUDED.status,updated_at=now()`,
      [farmId, submissionId, status],
    );
  }
}
