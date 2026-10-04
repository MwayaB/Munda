import { useEffect, useRef, useState } from 'react';
import type { Task } from '../../app/types.js';
import { plannerVoiceTranscript } from '../../app/api.js';
import { Field } from '../onboarding/Onboarding.js';

export const needsInstructionReview = (task: Task) =>
  Boolean(
    task.instructionAudio &&
    task.reportPromptAudio &&
    (!task.voiceTranscripts?.instructions?.confirmedAt ||
      !task.voiceTranscripts?.evidence?.confirmedAt),
  );

function TranscriptSection({
  farmId,
  task,
  kind,
}: {
  farmId: string;
  task: Task;
  kind: 'instructions' | 'evidence';
}) {
  const initial = task.voiceTranscripts?.[kind];
  const [transcript, setTranscript] = useState(initial);
  const [text, setText] = useState(initial?.confirmedText || initial?.machineText || '');
  const [confirmed, setConfirmed] = useState(Boolean(initial?.confirmedAt));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const field = useRef<HTMLTextAreaElement>(null);
  const run = async (confirm: boolean) => {
    setBusy(true);
    setError('');
    try {
      const result = await plannerVoiceTranscript(
        farmId,
        task.id,
        kind,
        confirm ? text : undefined,
      );
      setTranscript(result);
      setText(result.confirmedText || result.machineText);
      setConfirmed(Boolean(result.confirmedAt));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Transcription unavailable.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="planner-transcript-section">
      <h2>{kind === 'instructions' ? 'Instructions' : 'Evidence request'}</h2>
      <div className="voice">
        <audio
          controls
          preload="metadata"
          src={kind === 'instructions' ? task.instructionAudio : task.reportPromptAudio}
        />
      </div>
      <Field
        label={
          confirmed
            ? 'Human-confirmed transcript'
            : transcript
              ? 'What Munda heard · editable'
              : 'Transcript · editable'
        }
      >
        <textarea
          ref={field}
          rows={6}
          value={text}
          disabled={busy}
          readOnly={confirmed}
          placeholder="Listen to the recording and enter the transcript"
          onChange={(event) => {
            setText(event.target.value);
            setConfirmed(false);
          }}
        />
      </Field>
      {!transcript && (
        <div className="manual-transcription-notice">
          <b>Transcript not available yet</b>
          <span>
            You can enter it yourself or retry automatic transcription. Task delivery is unaffected.
          </span>
          <button className="secondary" disabled={busy} onClick={() => void run(false)}>
            Retry transcription
          </button>
        </div>
      )}
      <div className={`review-question transcript-check ${confirmed ? 'confirmed' : ''}`}>
        <div>
          <b>{confirmed ? 'Transcript confirmed' : 'Is this correct?'}</b>
          <span>Confirm that the text matches the recording.</span>
        </div>
        <div className="transcript-actions">
          <button
            className="confirm-transcript"
            aria-label={`Confirm ${kind} transcript`}
            disabled={busy || confirmed || !text.trim()}
            onClick={() => void run(true)}
          >
            ✓
          </button>
          <button
            className="edit-transcript"
            aria-label={`Edit ${kind} transcript`}
            disabled={busy || !confirmed}
            onClick={() => {
              setConfirmed(false);
              requestAnimationFrame(() => field.current?.focus());
            }}
          >
            ✎
          </button>
        </div>
      </div>
      {error && (
        <p role="alert" className="recording-error">
          {error}
        </p>
      )}
    </section>
  );
}

export function InstructionReview({
  farmId,
  task,
  onChanged,
  card = false,
}: {
  farmId: string;
  task: Task;
  onChanged?: () => void;
  card?: boolean;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const leave = () => {
      setOpen(false);
      onChanged?.();
    };
    window.addEventListener('popstate', leave);
    return () => window.removeEventListener('popstate', leave);
  }, [open, onChanged]);
  const close = () => {
    if (window.history.state?.instructionTranscript === task.id) {
      window.history.back();
      return;
    }
    setOpen(false);
    onChanged?.();
  };
  const action = (
    <button
      className={card ? 'primary' : 'text'}
      onClick={() => {
        window.history.pushState({ ...window.history.state, instructionTranscript: task.id }, '');
        setOpen(true);
      }}
    >
      Check instruction transcripts
    </button>
  );
  return (
    <>
      {card ? (
        <article className="review-card">
          <span className="alert">Instruction transcripts</span>
          <h2>{task.title}</h2>
          <p>
            Check the text captured from the planner’s recordings. This does not hold up field work.
          </p>
          {action}
        </article>
      ) : (
        action
      )}
      {open && (
        <section className="full-page-flow" aria-label="Check instruction transcripts">
          <div className="flow-inner planner-transcript-review">
            <button className="flow-exit" aria-label="Close transcript review" onClick={close}>
              ×
            </button>
            <p className="eyebrow">Instruction transcripts</p>
            <h1>{task.title}</h1>
            <p className="lead">
              Check what was said. Confirming text does not change or resend the recordings.
            </p>
            <TranscriptSection farmId={farmId} task={task} kind="instructions" />
            <TranscriptSection farmId={farmId} task={task} kind="evidence" />
            <div className="flow-footer">
              <button className="secondary" onClick={close}>
                Close
              </button>
            </div>
          </div>
        </section>
      )}
    </>
  );
}
