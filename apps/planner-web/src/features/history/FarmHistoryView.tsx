import { useState } from 'react';
import type { FarmHistoryObservation } from '../../app/types.js';
import { Mini } from '../../components/PlannerShared.js';

export function FarmHistoryView({
  observations,
  openObservation,
}: {
  observations: FarmHistoryObservation[];
  openObservation: (observationId: string) => void;
}) {
  const [kind, setKind] = useState<'all' | FarmHistoryObservation['kind']>('all');
  const [place, setPlace] = useState('all');
  const [date, setDate] = useState('');
  const places = [...new Set(observations.map((item) => item.place))].sort();
  const visible = observations.filter(
    (item) =>
      (kind === 'all' || item.kind === kind) &&
      (place === 'all' || item.place === place) &&
      (!date || item.capturedAt.slice(0, 10) === date),
  );
  return (
    <div className="stack farm-history-view">
      <div className="history-filters">
        <select
          aria-label="Filter farm history by source"
          value={kind}
          onChange={(event) => setKind(event.target.value as typeof kind)}
        >
          <option value="all">All observations</option>
          <option value="task_report">Task observations</option>
          <option value="operator_update">Operator updates</option>
        </select>
        <select
          aria-label="Filter farm history by place"
          value={place}
          onChange={(event) => setPlace(event.target.value)}
        >
          <option value="all">All places</option>
          {places.map((item) => (
            <option key={item}>{item}</option>
          ))}
        </select>
        <input
          aria-label="Filter farm history by capture date"
          type="date"
          value={date}
          onChange={(event) => setDate(event.target.value)}
        />
      </div>
      {visible.map((observation) => (
        <Mini
          key={observation.id}
          title={`${observation.kind === 'operator_update' ? 'Operator update' : observation.title} · ${observation.summary} · ${observation.place}`}
          action={() => openObservation(observation.id)}
        />
      ))}
      {visible.length === 0 && (
        <p className="empty-history">
          {observations.length
            ? 'No observations match these filters.'
            : 'No saved observations yet.'}
        </p>
      )}
    </div>
  );
}
