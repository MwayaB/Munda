import type { FarmHistoryObservation, Task } from '../../app/types.js';
import { observationExportUrl } from '../../app/api.js';
import { EvidenceGallery } from '../../components/EvidenceGallery.js';
import { Heading } from '../../components/PlannerShared.js';

export function ObservationDetail({
  farmId,
  observation,
  task,
  close,
  openTask,
  followUp,
}: {
  farmId: string;
  observation: FarmHistoryObservation;
  task?: Task;
  close: () => void;
  openTask: (taskId: string) => void;
  followUp: () => void;
}) {
  return (
    <main className="focus record-detail">
      <button className="flow-exit" onClick={close} aria-label="Close observation record">
        ×
      </button>
      <p className="eyebrow">
        {observation.kind === 'operator_update' ? 'Operator update' : 'Task observation'} · Saved
      </p>
      <h1>{observation.title}</h1>
      <p className="lead">What happened at {observation.place}, with its original evidence.</p>
      <section className="panel record-section">
        <Heading eye="Human-confirmed record" title="Observation" />
        <p className="record-transcript">{observation.summary}</p>
        {observation.voiceUrl && <audio controls preload="metadata" src={observation.voiceUrl} />}
        {observation.photoUrls.length > 0 && (
          <EvidenceGallery images={observation.photoUrls} label="Observation evidence photo" />
        )}
      </section>
      <section className="panel record-section">
        <Heading eye="Provenance" title="Record details" />
        <dl className="record-metadata">
          <div>
            <dt>Place</dt>
            <dd>{observation.place}</dd>
          </div>
          <div>
            <dt>Actual performer</dt>
            <dd>{observation.actualPerformer}</dd>
          </div>
          <div>
            <dt>Captured</dt>
            <dd>{new Date(observation.capturedAt).toLocaleString()}</dd>
          </div>
          <div>
            <dt>Reviewed</dt>
            <dd>{new Date(observation.reviewedAt).toLocaleString()}</dd>
          </div>
          <div>
            <dt>Source</dt>
            <dd>{task ? 'Assigned task' : 'Ad hoc operator update'}</dd>
          </div>
          <div>
            <dt>Submission ID</dt>
            <dd>{observation.submissionId}</dd>
          </div>
        </dl>
        {task && (
          <button className="text" onClick={() => openTask(task.id)}>
            View originating task
          </button>
        )}
      </section>
      <div className="actions record-actions">
        <button className="secondary" onClick={followUp}>
          Create follow-up task
        </button>
        <a
          className="primary button-link"
          href={observationExportUrl(farmId, observation.submissionId)}
          download
        >
          Export observation
        </a>
      </div>
    </main>
  );
}
