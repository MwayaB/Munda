import { useState } from 'react';
import type { PlannerVoiceNotice } from '../../app/types.js';
import { VoiceRecorder } from '../../components/VoiceRecorder.js';
import { Field } from '../onboarding/Onboarding.js';

export function VoiceNoticeFlow({
  operator,
  operatorLanguage,
  cancel,
  createTask,
  publish,
}: {
  operator: string;
  operatorLanguage: string;
  cancel: () => void;
  createTask: () => void;
  publish: (notice: PlannerVoiceNotice) => Promise<PlannerVoiceNotice>;
}) {
  const [title, setTitle] = useState('');
  const [context, setContext] = useState('');
  const [audio, setAudio] = useState('');
  const [published, setPublished] = useState<PlannerVoiceNotice | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState('');
  if (published)
    return (
      <div className="focus insight-flow">
        <button className="flow-exit" onClick={cancel} aria-label="Close shared update">
          ×
        </button>
        <div className="success-banner">
          ✓ Update shared. It will reach the operator after synchronization.
        </div>
        <p className="eyebrow">Planner-authored update</p>
        <h1>{published.title}</h1>
        <section className="panel published-update">
          <div className="row">
            <span className="alert">Update · information only</span>
            <span className="tag">Not heard</span>
          </div>
          {published.context && <p>{published.context}</p>}
          <audio controls src={published.audio} aria-label="Shared update" />
          <small>Waiting for synchronization to the operator’s Uthenga inbox</small>
        </section>
      </div>
    );
  return (
    <div className="overlay creation-overlay">
      <form
        className="modal task-modal update-modal"
        onSubmit={async (event) => {
          event.preventDefault();
          const notice: PlannerVoiceNotice = {
            id: crypto.randomUUID(),
            title: title.trim(),
            context: context.trim(),
            audio,
            sharedAt: new Date().toISOString(),
            delivery: 'waiting_for_sync',
          };
          setPublishing(true);
          setError('');
          try {
            setPublished(await publish(notice));
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : 'The update could not be shared.');
          } finally {
            setPublishing(false);
          }
        }}
      >
        <div className="row">
          <div>
            <p className="eyebrow">New update</p>
            <h2>What should the operator know?</h2>
          </div>
          <button type="button" onClick={cancel} aria-label="Close new update">
            ×
          </button>
        </div>
        <Field label="Update title · required">
          <input
            required
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="What should the operator know?"
          />
        </Field>
        <Field label="Short context · optional">
          <textarea
            value={context}
            onChange={(event) => setContext(event.target.value)}
            placeholder="Context shown alongside the voice recording"
          />
        </Field>
        <Field label={`${operatorLanguage} voice update · required`}>
          <VoiceRecorder
            value={audio}
            onChange={setAudio}
            recordLabel={`Record ${operatorLanguage} update`}
            recordedLabel={`Recorded ${operatorLanguage} update`}
          />
        </Field>
        <div className="notice-identity update-information">
          <span className="eyebrow">Information only</span>
          <p>
            This shares information with {operator || 'the operator'} and does not ask them to
            perform or report work.
          </p>
          <button type="button" className="text" onClick={createTask}>
            Action needed? Create a task
          </button>
        </div>
        <div className="actions">
          <button type="button" className="secondary" onClick={cancel}>
            Cancel
          </button>
          <button className="primary" disabled={publishing || !title.trim() || !audio}>
            {publishing ? 'Sharing…' : 'Share update'}
          </button>
        </div>
        {error && (
          <p className="recording-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </div>
  );
}
