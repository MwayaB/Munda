import { useState } from 'react';
import type { Insight, OperatorInsightUpdate } from '../../app/types.js';
import { VoiceRecorder } from '../../components/VoiceRecorder.js';
import { Field } from '../onboarding/Onboarding.js';

export function InsightFlow({
  insight,
  operator,
  back,
  createTask,
  validate,
  share,
}: {
  insight: Insight;
  operator: string;
  back: () => void;
  createTask: () => void;
  validate: () => Promise<void>;
  share: (update: OperatorInsightUpdate) => Promise<void>;
}) {
  const [stage, setStage] = useState<'detail' | 'share' | 'published'>(
    insight.operatorUpdate ? 'published' : 'detail',
  );
  const [title, setTitle] = useState(insight.operatorUpdate?.title ?? insight.title);
  const [context, setContext] = useState(insight.operatorUpdate?.context ?? '');
  const [audio, setAudio] = useState(insight.operatorUpdate?.audio ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const validated = insight.status === 'validated';

  if (stage === 'share')
    return (
      <div className="focus insight-flow">
        <button className="text" onClick={() => setStage('detail')}>
          ← Back
        </button>
        <p className="eyebrow">Share with operator</p>
        <h1>Share the validated insight</h1>
        <p className="lead">
          Record what this confirmed conclusion means for {operator || 'the operator'}.
        </p>
        <div className="insight-share-grid">
          <form
            className="panel insight-composer"
            onSubmit={async (event) => {
              event.preventDefault();
              const update: OperatorInsightUpdate = {
                title: title.trim(),
                context: context.trim(),
                audio,
                sharedAt: new Date().toISOString(),
                delivery: 'waiting_for_sync',
              };
              setSaving(true);
              setError('');
              try {
                await share(update);
                setStage('published');
              } catch (cause) {
                setError(
                  cause instanceof Error ? cause.message : 'The insight could not be shared.',
                );
              } finally {
                setSaving(false);
              }
            }}
          >
            <div className="validated-source">
              <span className="eyebrow">Validated insight</span>
              <b>{insight.title}</b>
              <small>{insight.supportLabel}</small>
            </div>
            <Field label="Operator-facing title · required">
              <input required value={title} onChange={(event) => setTitle(event.target.value)} />
            </Field>
            <Field label="Short context · optional">
              <textarea
                value={context}
                onChange={(event) => setContext(event.target.value)}
                placeholder="Context shown alongside the voice recording"
              />
            </Field>
            <Field label="Human voice update · required">
              <VoiceRecorder
                value={audio}
                onChange={setAudio}
                recordLabel="Record operator-facing voice update"
                recordedLabel="Recorded operator-facing insight update"
              />
            </Field>
            <div className="actions">
              <button type="button" className="secondary" onClick={() => setStage('detail')}>
                Cancel
              </button>
              <button className="primary" disabled={saving || !title.trim() || !audio}>
                {saving ? 'Sharing…' : 'Share insight'}
              </button>
            </div>
            {error && (
              <p className="recording-error" role="alert">
                {error}
              </p>
            )}
          </form>
          <aside className="sharing-rule">
            <b>Sharing rule</b>
            <p>This message inherits a human-validated insight. Its type cannot be changed.</p>
            <button className="text" onClick={createTask}>
              Action needed? Create a task
            </button>
          </aside>
        </div>
      </div>
    );

  if (stage === 'published' && insight.operatorUpdate)
    return (
      <div className="focus insight-flow">
        <button className="flow-exit" onClick={back} aria-label="Close shared insight">
          ×
        </button>
        <div className="success-banner">
          ✓ Voice insight shared. It will reach the operator after synchronization.
        </div>
        <p className="eyebrow">Operator update</p>
        <h1>{insight.operatorUpdate.title}</h1>
        <section className="panel published-update">
          <div className="row">
            <span className="alert">Validated insight</span>
            <span className="tag">Not heard</span>
          </div>
          {insight.operatorUpdate.context && <p>{insight.operatorUpdate.context}</p>}
          <audio controls src={insight.operatorUpdate.audio} aria-label="Shared voice insight" />
          <small>
            Shared {new Date(insight.operatorUpdate.sharedAt).toLocaleString()} · Waiting for
            synchronization
          </small>
        </section>
        <div className="delivery-meaning">
          <b>Delivery meaning</b>
          <span>
            “Heard” confirms acknowledged playback; it does not prove understanding or action.
          </span>
        </div>
      </div>
    );

  return (
    <div className="focus insight-flow">
      <button className="flow-exit" onClick={back} aria-label="Close insight validation">
        ×
      </button>
      <div className="insight-title-row">
        <div>
          <p className="eyebrow">Insight validation</p>
          <h1>Validate the farm insight</h1>
          <p className="lead">
            Confirm the conclusion is supported before sharing it with the operator.
          </p>
        </div>
        {validated ? (
          <button className="primary" onClick={() => setStage('share')}>
            Share with operator
          </button>
        ) : (
          <button
            className="primary"
            disabled={saving}
            onClick={async () => {
              setSaving(true);
              setError('');
              try {
                await validate();
              } catch (cause) {
                setError(
                  cause instanceof Error ? cause.message : 'The insight could not be validated.',
                );
              } finally {
                setSaving(false);
              }
            }}
          >
            {saving ? 'Validating…' : 'Validate insight'}
          </button>
        )}
      </div>
      <section className="panel validated-insight">
        <div className="row">
          <span className="alert">
            {validated ? 'Validated by planner' : 'Draft insight · validation required'}
          </span>
          <span className="tag">{validated ? 'Confirmed' : 'Awaiting decision'}</span>
        </div>
        <h2>{insight.title}</h2>
        <p>{insight.summary}</p>
        <small>
          {insight.supportLabel} · {insight.sourcePlace}
        </small>
      </section>
      {error && (
        <p className="recording-error" role="alert">
          {error}
        </p>
      )}
      {validated ? (
        <div className="share-explanation">
          <b>Tell the operator what the validated insight means</b>
          <span>Share information here. If the operator must act, create a task instead.</span>
          <button className="text" onClick={createTask}>
            Create a task
          </button>
        </div>
      ) : (
        <div className="validation-explanation">
          <b>Decision required</b>
          <span>
            Confirm that this conclusion follows from the reviewed report. It cannot be shared with
            the operator until validated.
          </span>
        </div>
      )}
    </div>
  );
}
