import type { Insight, Setup, Task } from '../../app/types.js';
import { InstructionReview, needsInstructionReview } from '../tasks/PlannerVoiceTranscript.js';
import { EmptyState, Tag } from '../../components/PlannerShared.js';

export function AttentionView({
  farmId,
  refresh,
  setup,
  tasks,
  insights,
  review,
  reviewInsight,
}: {
  farmId: string;
  refresh: () => void;
  setup: Setup;
  tasks: Task[];
  insights: Insight[];
  review: (task: Task) => void;
  reviewInsight: (insightId: string) => void;
}) {
  const reviewTasks = tasks.filter((task) => task.status === 'needs_review');
  const insightDrafts = insights.filter((insight) => insight.status === 'awaiting_validation');
  return (
    <div className="stack review-queue">
      {reviewTasks.map((item) => {
        const operatorUpdate = item.reviewKind === 'operator_update';
        return (
          <article className="review-card" key={item.id}>
            <div className="row">
              <span className="alert">
                {operatorUpdate ? 'Operator update' : 'Completed task report'}
              </span>
              <Tag>Evidence review required</Tag>
            </div>
            <h2>{item.title}</h2>
            <p>
              {setup.operator || 'Operator'} · {item.place}
            </p>
            <div className="card-meaning">
              <b>Decision pending</b>
              <span>
                {operatorUpdate
                  ? 'Check an unplanned voice-and-photo update submitted from the farm.'
                  : 'Check whether the operator’s evidence completes the assigned task.'}
              </span>
            </div>
            <div className="actions">
              <button className="primary" onClick={() => review(item)}>
                {operatorUpdate ? 'Review operator update' : 'Review task report'}
              </button>
            </div>
          </article>
        );
      })}
      {insightDrafts.map((insight) => (
        <article className="review-card insight-review-card" key={insight.id}>
          <div className="row">
            <span className="alert">Draft insight</span>
            <Tag>Validation required</Tag>
          </div>
          <h2>{insight.title}</h2>
          <p>{insight.summary}</p>
          <div className="card-meaning">
            <b>Decision pending</b>
            <span>Confirm whether this conclusion follows from the reviewed evidence.</span>
          </div>
          <div className="actions">
            <button className="primary" onClick={() => reviewInsight(insight.id)}>
              Validate insight
            </button>
          </div>
        </article>
      ))}
      {tasks.filter(needsInstructionReview).map((task) => (
        <InstructionReview key={task.id} farmId={farmId} task={task} card onChanged={refresh} />
      ))}
      {reviewTasks.length + insightDrafts.length + tasks.filter(needsInstructionReview).length ===
        0 && (
        <EmptyState
          eye="Nothing needs review"
          status="Up to date"
          title="The review queue is clear"
          copy="Task reports, operator updates and insight drafts will appear here."
        />
      )}
    </div>
  );
}
