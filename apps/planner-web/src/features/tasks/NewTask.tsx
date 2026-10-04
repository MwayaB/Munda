import type { Setup, Task } from '../../app/types.js';
import { VoiceRecorder } from '../../components/VoiceRecorder.js';
import { Field } from '../onboarding/Onboarding.js';
import type { TaskFormDraft } from './task-draft.js';

export function NewTask({
  setup,
  addPlace,
  draft,
  change,
  busy,
  error,
  initial,
  close,
  save,
}: {
  setup: Setup;
  addPlace: () => void;
  draft: TaskFormDraft;
  change: (patch: Partial<TaskFormDraft>) => void;
  busy: boolean;
  error?: string;
  initial?: { reportPrompt?: string } & Partial<
    Pick<
      Task,
      | 'title'
      | 'place'
      | 'subject'
      | 'plan'
      | 'planGoal'
      | 'instrumentKind'
      | 'photoCount'
      | 'markerRequired'
      | 'performerRequired'
      | 'origin'
      | 'suggestionId'
      | 'suggestionTaskId'
      | 'provenance'
    >
  >;
  close: () => void;
  save: (v: Omit<Task, 'id' | 'status'>) => void;
}) {
  const places = setup.places.filter(Boolean);
  const livestock = setup.livestock || [];
  const cropSubjects = setup.crops.filter((crop) => crop.name);
  const {
    step,
    title,
    place,
    subject,
    dueDate,
    instructionAudio,
    reportPromptAudio,
    photos,
    marker,
    performer,
    placement,
    existingPlan,
    newPlan,
    newGoal,
  } = draft;
  const suggestedTask = Boolean(initial?.suggestionId);
  const plan = suggestedTask
    ? initial?.plan
    : placement === 'existing'
      ? existingPlan
      : placement === 'new'
        ? newPlan
        : undefined;
  const submit = () =>
    save({
      title: title || 'Voice task instructions',
      place,
      subject,
      dueDate: dueDate || undefined,
      plan,
      planGoal: suggestedTask || placement === 'new' ? newGoal : undefined,
      instructionAudio,
      reportPromptAudio,
      photoCount: photos,
      markerRequired: marker,
      performerRequired: performer,
      instrumentKind: initial?.instrumentKind,
      origin: initial?.origin,
      suggestionId: initial?.suggestionId,
      suggestionTaskId: initial?.suggestionTaskId,
      provenance: initial?.provenance,
    });

  return (
    <div className="overlay creation-overlay">
      <form
        className="modal task-modal"
        onSubmit={(e) => {
          e.preventDefault();
          if (step === 1) change({ step: 2 });
          else submit();
        }}
      >
        <div className="row">
          <div>
            <p className="eyebrow">
              {suggestedTask ? 'Prepare suggested task' : 'New task'} · {step} of 2
            </p>
            <h2>{step === 1 ? 'What needs to be done?' : 'What should come back?'}</h2>
          </div>
          <button type="button" onClick={close} aria-label="Close new task">
            ×
          </button>
        </div>
        {step === 1 ? (
          <>
            <Field label={`Voice task instructions · human ${setup.operatorLanguage} recording`}>
              <VoiceRecorder
                value={instructionAudio}
                onChange={(instructionAudio) => change({ instructionAudio })}
                recordLabel={`Record ${setup.operatorLanguage} instructions`}
                recordedLabel={`Recorded ${setup.operatorLanguage} task instructions`}
              />
            </Field>
            <Field label="Planner task title">
              <input
                value={title}
                onChange={(e) => change({ title: e.target.value })}
                placeholder="Short title visible in the planner"
              />
            </Field>
            <Field label="Task about">
              <select value={subject} onChange={(e) => change({ subject: e.target.value })}>
                {cropSubjects.map((c) => (
                  <option key={`crop-${c.name}`}>Crop · {c.name}</option>
                ))}
                {livestock
                  .filter((g) => g.type)
                  .map((g) => (
                    <option key={`livestock-${g.type}-${g.identifier}`}>
                      Livestock · {g.type}
                      {g.identifier ? ` · ${g.identifier}` : ''}
                    </option>
                  ))}
                <option>Farm generally</option>
              </select>
            </Field>
            <Field label="Place">
              <select
                required
                value={place}
                onChange={(e) => change({ place: e.target.value })}
                disabled={!places.length}
              >
                <option value="">
                  {places.length ? 'Select an existing farm place' : 'No places have been added'}
                </option>
                {places.map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
              {!places.length && (
                <span className="field-help">
                  <button type="button" className="text" onClick={addPlace}>
                    Add a place
                  </button>
                </span>
              )}
            </Field>
            <Field label="Due date · optional">
              <input
                type="date"
                value={dueDate}
                onChange={(e) => change({ dueDate: e.target.value })}
              />
            </Field>
            {suggestedTask ? (
              <div className="note">
                <b>{initial?.plan ? 'Part of a plan' : 'Standalone task'}</b>
                <span>{initial?.plan || initial?.planGoal}</span>
              </div>
            ) : (
              <Field label="How does this task fit?">
                <select
                  value={placement}
                  onChange={(e) => change({ placement: e.target.value as typeof placement })}
                >
                  <option value="existing">Part of an existing plan</option>
                  <option value="new">Start a new plan</option>
                  <option value="standalone">Standalone task</option>
                </select>
              </Field>
            )}
            {!suggestedTask && placement === 'existing' && (
              <Field label="Existing plan">
                <select
                  value={existingPlan}
                  onChange={(e) => change({ existingPlan: e.target.value as typeof existingPlan })}
                >
                  <option>Instrument the farm</option>
                </select>
              </Field>
            )}
            {!suggestedTask && placement === 'new' && (
              <div className="cols">
                <Field label="New plan name">
                  <input
                    required
                    value={newPlan}
                    onChange={(e) => change({ newPlan: e.target.value })}
                  />
                </Field>
                <Field label="Plan goal">
                  <input
                    required
                    value={newGoal}
                    onChange={(e) => change({ newGoal: e.target.value })}
                  />
                </Field>
              </div>
            )}
          </>
        ) : (
          <>
            <p className="lead compact">Required before the operator can complete the task.</p>
            {initial?.reportPrompt && (
              <div className="note">
                <b>Suggested evidence to request</b>
                <p>{initial.reportPrompt}</p>
                <p>Adapt this guidance when recording what the operator should report.</p>
              </div>
            )}
            <Field label="Voice report · required">
              <VoiceRecorder
                value={reportPromptAudio}
                onChange={(reportPromptAudio) => change({ reportPromptAudio })}
                recordLabel="Record what the operator should report"
                recordedLabel="Recorded operator report prompt"
              />
            </Field>
            <Field label="Evidence photos">
              <select value={photos} onChange={(e) => change({ photos: Number(e.target.value) })}>
                <option value={1}>At least 1 photo</option>
                <option value={2}>At least 2 photos</option>
                <option value={3}>At least 3 photos</option>
              </select>
            </Field>
            <label className="option">
              <input
                type="checkbox"
                checked={marker}
                onChange={(e) => change({ marker: e.target.checked })}
              />{' '}
              Marker visible in one photo
            </label>
            <label className="option">
              <input
                type="checkbox"
                checked={performer}
                onChange={(e) => change({ performer: e.target.checked })}
              />{' '}
              Ask for actual performer
            </label>
            <p className="field-help">
              Completion time and available location are captured automatically.
            </p>
          </>
        )}
        <div className="actions">
          <button
            className="secondary"
            type="button"
            onClick={step === 1 ? close : () => change({ step: 1 })}
          >
            {step === 1 ? 'Cancel' : 'Back'}
          </button>
          <button
            className="primary"
            disabled={
              busy || !places.length || !instructionAudio || (step === 2 && !reportPromptAudio)
            }
          >
            {busy
              ? 'Saving…'
              : step === 1
                ? 'Continue'
                : suggestedTask
                  ? 'Save task draft'
                  : 'Create task'}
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
