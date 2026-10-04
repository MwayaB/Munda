import { useEffect, useState } from 'react';
import { InstructionReview, needsInstructionReview } from '../tasks/PlannerVoiceTranscript.js';
import type { WeatherForecast } from '@munda/contracts';
import { getSetupReadiness } from '../onboarding/readiness.js';
import { ReadinessStatus } from '../onboarding/Onboarding.js';
import type { InstrumentObservation } from '../plans/instrument-plan.js';
import { SuggestionCard } from '../plans/SuggestionCard.js';
import type { FarmSuggestion } from '../plans/ai-suggestions.js';
import { isTaskOverdue } from '../tasks/due-date.js';
import { getWeather } from '../../app/api.js';
import { isActiveTask } from '../../app/task-state.js';
import type { FarmHistoryObservation, Insight, Setup, Task, TaskSeed } from '../../app/types.js';
import {
  EmptyState,
  Heading,
  Metric,
  Mini,
  Tag,
  TaskRow,
  ViewMore,
} from '../../components/PlannerShared.js';
import { WeatherCard } from '../weather/WeatherCard.js';

export function HomeView({
  refreshState,
  farmId,
  setup,
  tasks,
  insights,
  farmHistory,
  openObservation,
  review,
  reviewInsight,
  suggestions,
  suggestionsLoading,
  suggestionsError,
  readinessDismissed,
  dismissReadiness,
  prepareSuggestedTask,
  removeSuggestion,
  updateSuggestion,
  viewAttention,
  viewTasks,
  viewHistory,
}: {
  refreshState: {
    refreshing: boolean;
    lastUpdated: Date | null;
    error: string;
    refresh: () => void;
  };
  farmId: string;
  setup: Setup;
  tasks: Task[];
  insights: Insight[];
  observations: InstrumentObservation[];
  farmHistory: FarmHistoryObservation[];
  openObservation: (observationId: string) => void;
  review: (task: Task) => void;
  reviewInsight: (id: string) => void;
  suggestions: FarmSuggestion[];
  suggestionsLoading: boolean;
  suggestionsError: string;
  readinessDismissed: boolean;
  dismissReadiness: () => void;
  prepareSuggestedTask: (task: TaskSeed) => void;
  removeSuggestion: (suggestionId: string) => void;
  updateSuggestion: (suggestion: FarmSuggestion) => void;
  viewAttention: () => void;
  viewTasks: () => void;
  viewHistory: () => void;
}) {
  const reviewTasks = tasks.filter((task) => task.status === 'needs_review');
  const insightDrafts = insights.filter((insight) => insight.status === 'awaiting_validation');
  const instructionReviews = tasks.filter(needsInstructionReview);
  const reviewCount = reviewTasks.length + insightDrafts.length + instructionReviews.length;
  const fieldTasks = tasks.filter((task) => ['waiting_for_sync', 'in_field'].includes(task.status));
  const overdueTasks = tasks.filter((task) => isTaskOverdue(task));
  const readiness = getSetupReadiness(setup);
  const suggestedPlanLimit = 3;
  const visibleSuggestionCount = suggestedPlanLimit;
  const activePlanCount = new Set(
    tasks
      .filter(isActiveTask)
      .map((task) => task.plan)
      .filter((plan): plan is string => Boolean(plan)),
  ).size;
  const [weather, setWeather] = useState<WeatherForecast | null | undefined>(undefined);
  const [weatherError, setWeatherError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    if (!setup.location.trim()) {
      setWeather(null);
      setWeatherError('');
      return () => controller.abort();
    }
    setWeather(undefined);
    setWeatherError('');
    getWeather(setup.location, farmId, controller.signal)
      .then(setWeather)
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setWeather(null);
        setWeatherError(
          error instanceof Error ? error.message : 'The weather forecast is unavailable.',
        );
      });
    return () => controller.abort();
  }, [farmId, setup.location, setup.useLocation]);

  return (
    <>
      <div className="row" aria-label="Farm work freshness">
        <small role="status">
          {refreshState.refreshing
            ? 'Refreshing farm work…'
            : refreshState.lastUpdated
              ? `Farm work updated ${refreshState.lastUpdated.toLocaleString()}`
              : 'Farm work has not been refreshed yet'}
        </small>
        <button
          type="button"
          className="text"
          disabled={refreshState.refreshing}
          onClick={refreshState.refresh}
        >
          <span aria-hidden="true">↻</span> Refresh
        </button>
      </div>
      {refreshState.error && (
        <p role="alert" className="recording-error">
          {refreshState.error}
        </p>
      )}
      <ReadinessStatus
        ready={readiness.ready}
        missing={readiness.missing}
        dismissed={readinessDismissed}
        dismiss={dismissReadiness}
      />
      <div className="metrics">
        <Metric n={fieldTasks.length} l="Waiting on operator" />
        <Metric n={reviewCount} l="Needs review" />
        <Metric n={overdueTasks.length} l="Overdue" />
        <Metric n={activePlanCount} l="Active plans" />
      </div>
      <WeatherCard setup={setup} weather={weather} error={weatherError} />
      <div className="grid">
        <section>
          <Heading
            eye="Priority"
            title="Needs your review"
            count={`${reviewCount} ${reviewCount === 1 ? 'item' : 'items'}`}
          />
          {reviewCount ? (
            <div className="review-queue">
              {reviewTasks.slice(0, 3).map((item) => {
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
              {insightDrafts.slice(0, Math.max(0, 3 - reviewTasks.length)).map((insight) => (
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
              {instructionReviews
                .slice(0, Math.max(0, 3 - reviewTasks.length - insightDrafts.length))
                .map((task) => (
                  <InstructionReview
                    key={task.id}
                    farmId={farmId}
                    task={task}
                    card
                    onChanged={refreshState.refresh}
                  />
                ))}
              {reviewCount > 3 && <ViewMore onClick={viewAttention} label="View all reviews" />}
            </div>
          ) : (
            <EmptyState
              eye="Nothing needs review"
              status="Up to date"
              title="Task reports, operator updates and insight drafts will appear here"
              copy="Every card will state the source and the planner decision that is still required."
            />
          )}
          {overdueTasks.length > 0 && (
            <div className="stack">
              <Heading
                eye="Schedule attention"
                title="Overdue tasks"
                count={`${overdueTasks.length} ${overdueTasks.length === 1 ? 'task' : 'tasks'}`}
              />
              {overdueTasks.slice(0, 3).map((task) => (
                <TaskRow key={`overdue-${task.id}`} task={task} />
              ))}
              {overdueTasks.length > 3 && <ViewMore onClick={viewTasks} label="View all tasks" />}
            </div>
          )}
          <Heading
            eye="In the field"
            title="Waiting on operator"
            count={`${fieldTasks.length} tasks`}
          />
          {fieldTasks.length ? (
            <>
              {fieldTasks.slice(0, 3).map((task) => (
                <TaskRow key={task.id} task={task} />
              ))}
              {fieldTasks.length > 3 && <ViewMore onClick={viewTasks} label="View all tasks" />}
            </>
          ) : (
            <EmptyState
              eye="No active field work"
              status="Waiting for tasks"
              title="There are no tasks with the operator"
              copy="Approved tasks will appear here while the operator carries them out and records observations."
            />
          )}
        </section>
        <aside>
          <Heading
            eye="Munda suggestions"
            title="Suggested work"
            count={suggestions.length ? 'Review required' : undefined}
          />
          <SuggestionCard
            farmId={farmId}
            suggestions={suggestions.slice(0, visibleSuggestionCount)}
            loading={suggestionsLoading}
            loadError={suggestionsError}
            prepareTask={prepareSuggestedTask}
            removeSuggestion={removeSuggestion}
            updateSuggestion={updateSuggestion}
          />
          {suggestions.length > visibleSuggestionCount && (
            <ViewMore onClick={viewTasks} label="View all suggested work" />
          )}
          <Heading eye="Farm history" title="Saved observations" />
          {farmHistory.length === 0 ? (
            <p className="empty-history">No saved observations yet.</p>
          ) : (
            <>
              {farmHistory.slice(0, 3).map((observation) => (
                <Mini
                  key={observation.id}
                  title={`${observation.kind === 'operator_update' ? 'Operator update' : observation.title} · ${observation.summary} · ${observation.place}`}
                  action={() => openObservation(observation.id)}
                />
              ))}
              {farmHistory.length > 3 && (
                <ViewMore onClick={viewHistory} label="View all farm history" />
              )}
            </>
          )}
        </aside>
      </div>
    </>
  );
}
