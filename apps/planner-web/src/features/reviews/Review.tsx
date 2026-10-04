import { useEffect, useRef, useState } from 'react';
import type { SubmissionTranscription } from '@munda/contracts';
import type { Task } from '../../app/types.js';
import { VoiceRecorder } from '../../components/VoiceRecorder.js';
import { EvidenceGallery } from '../../components/EvidenceGallery.js';
import { Field } from '../onboarding/Onboarding.js';

export function Review({
  task,
  operator,
  operatorLanguage,
  busy,
  error,
  back,
  prepareTranscript,
  createManualTranscript,
  confirmTranscript,
  requestEvidence,
  complete,
}: {
  task: Task;
  operator: string;
  operatorLanguage: string;
  busy: boolean;
  error?: string;
  back: () => void;
  prepareTranscript: () => Promise<SubmissionTranscription>;
  createManualTranscript: (
    submissionId: string,
    transcriptText: string,
  ) => Promise<SubmissionTranscription>;
  confirmTranscript: (
    submissionId: string,
    confirmedText: string,
  ) => Promise<SubmissionTranscription>;
  requestEvidence: (reason: string, guidanceAudio: string) => Promise<void>;
  complete: (confirmedText: string) => void;
}) {
  const performer = task.actualPerformer || operator || 'Operator';
  const capturedAt = task.reportCapturedAt
    ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(
        new Date(task.reportCapturedAt),
      )
    : 'Capture time unavailable';
  const [transcription, setTranscription] = useState<SubmissionTranscription | null>(
    task.transcription || null,
  );
  const [transcript, setTranscript] = useState(
    task.transcription?.confirmedText || task.transcription?.machineText || '',
  );
  const [transcriptConfirmed, setTranscriptConfirmed] = useState(
    Boolean(task.transcription?.confirmedAt && task.transcription.confirmedText),
  );
  const transcriptField = useRef<HTMLTextAreaElement>(null);
  const [transcriptionBusy, setTranscriptionBusy] = useState(!task.transcription);
  const [transcriptionError, setTranscriptionError] = useState('');
  const [requesting, setRequesting] = useState(false);
  const [reason, setReason] = useState('Clearer voice report');
  const [guidanceAudio, setGuidanceAudio] = useState('');
  const [requestBusy, setRequestBusy] = useState(false);
  const [requestError, setRequestError] = useState('');
  useEffect(() => {
    if (transcription) return;
    let active = true;
    setTranscriptionBusy(true);
    prepareTranscript()
      .then((prepared) => {
        if (!active) return;
        setTranscription(prepared);
        setTranscript(prepared.confirmedText || prepared.machineText);
        setTranscriptConfirmed(Boolean(prepared.confirmedAt && prepared.confirmedText));
      })
      .catch((cause) => {
        if (active)
          setTranscriptionError(
            cause instanceof Error ? cause.message : 'The report could not be transcribed.',
          );
      })
      .finally(() => {
        if (active) setTranscriptionBusy(false);
      });
    return () => {
      active = false;
    };
  }, [prepareTranscript, transcription]);

  if (requesting)
    return (
      <div className="focus evidence-request-page">
        <button
          className="flow-exit"
          onClick={() => setRequesting(false)}
          aria-label="Return to report review"
        >
          ×
        </button>
        <p className="eyebrow">Request more evidence</p>
        <h1>What else does the operator need to send?</h1>
        <p className="lead">{task.title} · Existing evidence will remain attached.</p>
        <form
          className="panel review-stage"
          onSubmit={async (event) => {
            event.preventDefault();
            setRequestBusy(true);
            setRequestError('');
            try {
              await requestEvidence(reason, guidanceAudio);
            } catch (cause) {
              setRequestError(
                cause instanceof Error ? cause.message : 'The evidence request could not be sent.',
              );
            } finally {
              setRequestBusy(false);
            }
          }}
        >
          <Field label="What is needed?">
            <select value={reason} onChange={(event) => setReason(event.target.value)}>
              <option>Clearer voice report</option>
              <option>Additional explanation</option>
              <option>More photos</option>
              <option>Marker visible in a photo</option>
              <option>Evidence from the correct place</option>
              <option>Actual performer’s name</option>
              <option>Other</option>
            </select>
          </Field>
          <Field label="Voice guidance for the operator">
            <VoiceRecorder
              value={guidanceAudio}
              onChange={setGuidanceAudio}
              recordLabel={`Record ${operatorLanguage} guidance`}
              recordedLabel={`Recorded ${operatorLanguage} follow-up guidance`}
            />
          </Field>
          <div className="actions">
            <button type="button" className="secondary" onClick={() => setRequesting(false)}>
              Cancel
            </button>
            <button className="primary" disabled={requestBusy || !guidanceAudio}>
              {requestBusy ? 'Sending…' : 'Send request'}
            </button>
          </div>
          {requestError && (
            <p className="recording-error" role="alert">
              {requestError}
            </p>
          )}
        </form>
      </div>
    );

  const operatorUpdate = task.reviewKind === 'operator_update';
  const manualTranscription = Boolean(transcriptionError && !transcription);
  const humanEntered = transcription?.provider === 'human-reviewer';
  return (
    <div className="focus">
      <button className="flow-exit" onClick={back} aria-label="Close task review">
        ×
      </button>
      <p className="eyebrow">{operatorUpdate ? 'Operator update' : 'Task report'} · Review</p>
      <h1>{operatorUpdate ? 'Review the operator’s update' : 'Review the task report'}</h1>
      <p className="lead">
        {task.title} · {task.place} · {operator || 'Operator'}
      </p>
      <section className="panel review-stage">
        <div className="review-audio">
          <b>Original recording</b>
          {task.reportVoice ? (
            <audio controls preload="metadata" src={task.reportVoice} />
          ) : (
            <span>Recording unavailable</span>
          )}
        </div>
        <Field
          label={`${transcriptConfirmed ? 'Human-confirmed transcript' : humanEntered || manualTranscription ? 'Reviewer transcript · editable' : 'What Munda heard · editable'} · ${operatorLanguage} to English`}
        >
          <textarea
            ref={transcriptField}
            value={transcript}
            disabled={transcriptionBusy}
            readOnly={transcriptConfirmed}
            placeholder={
              transcriptionBusy
                ? 'Transcribing the operator report…'
                : manualTranscription
                  ? 'Listen to the recording and enter the transcript here'
                  : undefined
            }
            onChange={(event) => {
              setTranscript(event.target.value);
              setTranscriptConfirmed(false);
            }}
          />
        </Field>
        {transcriptionError && (
          <div className="manual-transcription-notice" role="status">
            <b>Automatic transcription is unavailable</b>
            <span>Listen to the recording, enter the transcript above, then confirm it.</span>
          </div>
        )}
        <div
          className={`review-question transcript-check ${transcriptConfirmed ? 'confirmed' : ''}`}
        >
          <div>
            <b>{transcriptConfirmed ? 'Transcript confirmed' : 'Is this correct?'}</b>
            <span>
              {transcriptConfirmed
                ? 'The transcript is ready to save.'
                : 'Confirm that the text matches the original recording.'}
            </span>
          </div>
          <div className="transcript-actions">
            <button
              type="button"
              className="confirm-transcript"
              aria-label="Confirm transcript"
              disabled={
                transcriptionBusy || transcriptConfirmed || !transcript.trim() || !task.submissionId
              }
              onClick={async () => {
                if (!task.submissionId) return;
                setTranscriptionBusy(true);
                setTranscriptionError('');
                try {
                  const prepared =
                    transcription ||
                    (await createManualTranscript(task.submissionId, transcript.trim()));
                  const confirmed = await confirmTranscript(task.submissionId, transcript.trim());
                  setTranscription(confirmed || prepared);
                  setTranscript(confirmed.confirmedText || confirmed.machineText);
                  setTranscriptConfirmed(true);
                } catch (cause) {
                  setTranscriptionError(
                    cause instanceof Error
                      ? cause.message
                      : 'The transcript could not be confirmed.',
                  );
                } finally {
                  setTranscriptionBusy(false);
                }
              }}
            >
              ✓
            </button>
            <button
              type="button"
              className="edit-transcript"
              aria-label="Edit transcript"
              disabled={transcriptionBusy || !transcriptConfirmed}
              onClick={() => {
                setTranscriptConfirmed(false);
                requestAnimationFrame(() => transcriptField.current?.focus());
              }}
            >
              ✎
            </button>
          </div>
        </div>
        <EvidenceGallery images={task.evidencePhotos || []} label="Task evidence photo" />

        <div className="evidence">
          {performer} <span>{capturedAt}</span>
          <span>{task.place}</span>
        </div>
        <div className="actions">
          <button
            className="text"
            onClick={() => {
              setReason('Additional explanation');
              setRequesting(true);
            }}
          >
            Request more evidence
          </button>
          <button
            className="primary"
            disabled={
              transcriptionBusy ||
              busy ||
              !transcriptConfirmed ||
              !transcript.trim() ||
              !transcription ||
              !task.submissionId
            }
            onClick={() => complete(transcript.trim())}
          >
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </section>
      {error && (
        <p className="recording-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
