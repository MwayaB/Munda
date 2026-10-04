import type { FarmHistoryObservation, Task } from '../../app/types.js';
import { Heading } from '../../components/PlannerShared.js';

export function TaskDetail({
  task,
  observation,
  close,
  openObservation,
}: {
  task: Task;
  observation?: FarmHistoryObservation;
  close: () => void;
  openObservation: (observationId: string) => void;
}) {
  return (
    <main className="focus record-detail">
      <button className="flow-exit" onClick={close} aria-label="Close completed task">
        ×
      </button>
      <p className="eyebrow">Completed task · Work record</p>
      <h1>{task.title}</h1>
      <p className="lead">What was requested, where it belonged, and what evidence returned.</p>
      <section className="panel record-section">
        <Heading eye="Task" title="Assignment details" />
        <dl className="record-metadata">
          <div>
            <dt>Status</dt>
            <dd>Completed</dd>
          </div>
          <div>
            <dt>Plan</dt>
            <dd>{task.plan || 'Standalone task'}</dd>
          </div>
          <div>
            <dt>Place</dt>
            <dd>{task.place}</dd>
          </div>
          <div>
            <dt>About</dt>
            <dd>{task.subject || 'Farm generally'}</dd>
          </div>
          <div>
            <dt>Due date</dt>
            <dd>{task.dueDate || 'No due date recorded'}</dd>
          </div>
          <div>
            <dt>Evidence requested</dt>
            <dd>{task.photoCount || 1}+ photos and a voice report</dd>
          </div>
        </dl>
        {task.instructionAudio && (
          <div className="record-audio">
            <b>Chichewa task instructions</b>
            <audio controls src={task.instructionAudio} />
          </div>
        )}
        {task.reportPromptAudio && (
          <div className="record-audio">
            <b>Observation prompt</b>
            <audio controls src={task.reportPromptAudio} />
          </div>
        )}
      </section>
      <section className="panel record-section">
        <Heading eye="Result" title="Returned observation" />
        {observation ? (
          <>
            <p>{observation.summary}</p>
            <button className="text" onClick={() => openObservation(observation.id)}>
              View observation and evidence
            </button>
          </>
        ) : (
          <p>No linked observation could be found.</p>
        )}
      </section>
    </main>
  );
}
