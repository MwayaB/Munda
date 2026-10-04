import { useEffect, useState } from 'react';
import type { TaskSeed } from '../../app/types.js';
import { decidePlannerSuggestion, decideSuggestedTask } from '../../app/api.js';
import type { FarmSuggestion } from './ai-suggestions.js';
import type { SuggestedPlanTask } from '@munda/contracts';

export function SuggestionCard({
  farmId,
  suggestions,
  loading,
  loadError,
  prepareTask,
  removeSuggestion,
  updateSuggestion,
}: {
  farmId: string;
  suggestions: FarmSuggestion[];
  loading: boolean;
  loadError: string;
  prepareTask: (task: TaskSeed) => void;
  removeSuggestion: (id: string) => void;
  updateSuggestion: (suggestion: FarmSuggestion) => void;
}) {
  const [reviewing, setReviewing] = useState<FarmSuggestion | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!reviewing) return;
    const leave = () => {
      setReviewing(null);
      setError('');
    };
    window.addEventListener('popstate', leave);
    return () => window.removeEventListener('popstate', leave);
  }, [reviewing]);
  const close = () => {
    if (window.history.state?.suggestionReview) window.history.back();
    setReviewing(null);
    setError('');
  };
  const items =
    reviewing?.tasks ??
    (reviewing
      ? [
          {
            id: 'legacy',
            title: reviewing.title,
            uncertainty: reviewing.reason,
            reportPrompt: reviewing.reportPrompt,
            trigger: reviewing.trigger,
            suggestedPlace: reviewing.suggestedPlace,
            dependsOn: [],
            decision: 'undecided' as const,
            taskId: null,
          },
        ]
      : []);
  const prepare = (item: SuggestedPlanTask) => {
    if (!reviewing) return;
    const { suggestionReview: _review, ...caller } = window.history.state || {};
    window.history.replaceState(caller, '');
    prepareTask({
      title: item.title,
      place: item.instrumentKind ? '' : item.suggestedPlace,
      plan:
        items.filter((task) => task.decision === 'accepted').length > 1
          ? reviewing.planTitle
          : undefined,
      planGoal: reviewing.goalStatement || reviewing.reason,
      instrumentKind: item.instrumentKind || reviewing.instrumentKind || undefined,
      photoCount: 2,
      markerRequired: Boolean(item.instrumentKind || reviewing.instrumentKind),
      performerRequired: true,
      origin: 'ai_suggested',
      suggestionId: reviewing.id,
      suggestionTaskId: reviewing.tasks ? item.id : undefined,
      provenance: reviewing.provenance,
      reportPrompt: item.reportPrompt,
    });
    close();
  };
  const decide = async (item: SuggestedPlanTask, decision: 'accepted' | 'dismissed') => {
    if (!reviewing) return;
    setBusy(true);
    setError('');
    try {
      if (reviewing.tasks) {
        const updated = await decideSuggestedTask(farmId, reviewing.id, item.id, decision);
        setReviewing(updated);
        updateSuggestion(updated);
        if (updated.tasks?.every((task) => task.decision === 'dismissed' || task.taskId)) {
          removeSuggestion(updated.id);
          close();
        }
      } else if (decision === 'accepted') prepare(item);
      else {
        await decidePlannerSuggestion(farmId, reviewing.id, 'dismissed');
        removeSuggestion(reviewing.id);
        close();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the decision.');
    } finally {
      setBusy(false);
    }
  };
  if (!suggestions.length)
    return (
      <article className="insight empty-state">
        <div className="row">
          <span className="alert">No AI suggestions yet</span>
          <span className="tag">{loading ? 'Preparing' : 'Waiting for context'}</span>
        </div>
        <h2>Suggested work will appear here</h2>
        <p>
          {loading
            ? 'Munda is preparing suggestions from the current farm context.'
            : loadError ||
              'Suggestions will appear when reviewed farm evidence points to useful next work.'}
        </p>
      </article>
    );
  return (
    <>
      {suggestions.map((suggestion) => (
        <article className="plan-suggestion" key={suggestion.id}>
          <div>
            <span className="alert">
              {(suggestion.tasks?.length ?? 1) === 1 ? 'Suggested task' : 'Suggested plan'}
            </span>
            <h3>{suggestion.planTitle}</h3>
            <p>{suggestion.goalStatement || suggestion.reason}</p>
            <small>
              {suggestion.tasks?.length ?? 1} proposed{' '}
              {(suggestion.tasks?.length ?? 1) === 1 ? 'task' : 'tasks'}
            </small>
          </div>
          <button
            className="primary"
            onClick={() => {
              window.history.pushState(
                { ...window.history.state, suggestionReview: suggestion.id },
                '',
              );
              setReviewing(suggestion);
              setError('');
            }}
          >
            Review {(suggestion.tasks?.length ?? 1) === 1 ? 'task' : 'plan'}
          </button>
        </article>
      ))}
      {reviewing && (
        <section className="full-page-flow" aria-label="Review suggested work">
          <div className="flow-inner">
            <button
              className="flow-exit"
              disabled={busy}
              onClick={close}
              aria-label="Close suggestion review"
            >
              ×
            </button>
            <p className="eyebrow">Suggested {items.length === 1 ? 'task' : 'plan'} review</p>
            <h1>{reviewing.planTitle}</h1>
            <p className="lead">{reviewing.goalStatement || reviewing.reason}</p>
            <details className="suggestion-detail">
              <summary>Why this work?</summary>
              <p>{reviewing.reason}</p>
            </details>
            <div className="review-task-list">
              {items.map((item) => (
                <article className={`review-task ${item.decision}`} key={item.id}>
                  <div>
                    <p className="eyebrow">{item.taskId ? 'Prepared task' : 'Proposed task'}</p>
                    <h3>{item.title}</h3>
                    <p>{item.uncertainty}</p>
                    {item.fabrication && (
                      <details className="suggestion-detail">
                        <summary>Open fabrication guide</summary>
                        <p>
                          <b>Make:</b> {item.fabrication}
                        </p>
                        <p>
                          <b>Use:</b> {item.use}
                        </p>
                        {item.sources?.map(
                          (source) =>
                            source.url && (
                              <p key={source.id}>
                                <a href={source.url} target="_blank" rel="noreferrer">
                                  {source.title} ↗
                                </a>
                              </p>
                            ),
                        )}
                      </details>
                    )}
                    <details className="suggestion-detail">
                      <summary>View task details</summary>
                      <p>
                        <b>Evidence to collect</b>
                      </p>
                      <p className="evidence-guidance">{item.reportPrompt}</p>
                      <p>
                        <b>When:</b> {item.trigger}
                      </p>
                      <p>
                        <b>Place:</b> {item.suggestedPlace}
                      </p>
                      {!!item.dependsOn.length && (
                        <p>
                          <b>Requires completed and reviewed work:</b>{' '}
                          {item.dependsOn
                            .map((id) => items.find((task) => task.id === id)?.title || id)
                            .join('; ')}
                        </p>
                      )}
                    </details>
                  </div>
                  <div className="decision-buttons">
                    {item.taskId ? (
                      <span className="tag">Prepared</span>
                    ) : (
                      <>
                        <button
                          className={item.decision === 'accepted' ? 'primary' : 'secondary'}
                          disabled={
                            busy ||
                            items.some((task) => task.taskId) ||
                            item.decision === 'accepted'
                          }
                          onClick={() => void decide(item, 'accepted')}
                        >
                          Accept
                        </button>
                        <button
                          className={
                            item.decision === 'dismissed' ? 'dismiss-selected' : 'secondary'
                          }
                          disabled={
                            busy ||
                            items.some((task) => task.taskId) ||
                            item.decision === 'dismissed'
                          }
                          onClick={() => void decide(item, 'dismissed')}
                        >
                          Dismiss
                        </button>
                      </>
                    )}
                  </div>
                </article>
              ))}
            </div>
            <div className="flow-footer">
              <button
                className="primary"
                disabled={
                  busy ||
                  items.some((task) => task.decision === 'undecided') ||
                  !items.some((task) => task.decision === 'accepted' && !task.taskId)
                }
                onClick={() => {
                  const next = items.find((task) => task.decision === 'accepted' && !task.taskId);
                  if (next) prepare(next);
                }}
              >
                {items.some((task) => task.taskId)
                  ? 'Continue preparation'
                  : 'Prepare accepted work'}
              </button>
              <button className="secondary" disabled={busy} onClick={close}>
                Close
              </button>
            </div>
            {error && (
              <p className="recording-error" role="alert">
                {error}
              </p>
            )}
          </div>
        </section>
      )}
    </>
  );
}
