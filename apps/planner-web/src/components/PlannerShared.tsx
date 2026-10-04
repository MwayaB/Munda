import { useState, type ReactNode } from 'react';
import { InstructionReview } from '../features/tasks/PlannerVoiceTranscript.js';
import type { Setup, Step, Tab, Task } from '../app/types.js';
import { taskDueDateCopy } from '../features/tasks/due-date.js';
import { Summary } from '../features/onboarding/Onboarding.js';

export function PlannerStartup({
  title,
  copy,
  children,
}: {
  title: string;
  copy: string;
  children?: ReactNode;
}) {
  return (
    <main className="focus">
      <p className="eyebrow">Munda planner</p>
      <h1>{title}</h1>
      <p className="lead">{copy}</p>
      {children}
    </main>
  );
}

export function Side({
  setup,
  tab,
  select,
  menu,
}: {
  setup: Setup;
  tab: Tab;
  select: (tab: Tab) => void;
  menu: () => void;
}) {
  return (
    <aside className="side">
      <div className="brand">
        MUNDA
        <small>
          {setup.farm.toUpperCase()}
          <br />
          Farm planning · active
        </small>
      </div>
      <nav>
        {(['home', 'tasks', 'insights'] as Tab[]).map((item) => (
          <button key={item} className={tab === item ? 'active' : ''} onClick={() => select(item)}>
            {cap(item)}
          </button>
        ))}
      </nav>
      <button className="menu" onClick={menu}>
        <span aria-hidden="true">⚙</span> Farm setup
      </button>
      <div className="who">
        <b>{setup.planner} · Planner</b>
        <small>Planner workspace</small>
      </div>
    </aside>
  );
}

export function Header({
  title,
  copy,
  action,
  actionLabel = 'New task',
  secondaryAction,
  secondaryActionLabel,
}: {
  title: string;
  copy: string;
  action?: () => void;
  actionLabel?: string;
  secondaryAction?: () => void;
  secondaryActionLabel?: string;
}) {
  return (
    <header className="head">
      <div>
        <p className="eyebrow">Planner workspace</p>
        <h1>{title}</h1>
        <p>{copy}</p>
      </div>
      {action && (
        <button className="primary" onClick={action}>
          ＋ {actionLabel}
        </button>
      )}
      {secondaryAction && (
        <button className="primary" onClick={secondaryAction}>
          ＋ {secondaryActionLabel}
        </button>
      )}
    </header>
  );
}

export function EmptyState({
  eye,
  status,
  title,
  copy,
}: {
  eye: string;
  status: string;
  title: string;
  copy: string;
}) {
  return (
    <article className="insight empty-state">
      <div className="row">
        <span className="alert">{eye}</span>
        <Tag>{status}</Tag>
      </div>
      <h2>{title}</h2>
      <p>{copy}</p>
    </article>
  );
}

export function Heading({ eye, title, count }: { eye: string; title: string; count?: string }) {
  return (
    <div className="heading">
      <div>
        <p className="eyebrow">{eye}</p>
        <h2>{title}</h2>
      </div>
      {count && <Tag>{count}</Tag>}
    </div>
  );
}

export function ViewMore({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <div className="view-more">
      <button className="text" onClick={onClick}>
        {label} →
      </button>
    </div>
  );
}

export function Metric({ n, l }: { n: number; l: string }) {
  return (
    <div className="metric">
      <small>{l}</small>
      <b>{n}</b>
    </div>
  );
}

export function Tag({ children }: { children: ReactNode }) {
  return <span className="tag">{children}</span>;
}

export function TaskRow({
  task,
  farmId,
  approve,
  open,
}: {
  task: Task;
  farmId?: string;
  approve?: () => Promise<void>;
  open?: () => void;
}) {
  const [approving, setApproving] = useState(false);
  const [approvalError, setApprovalError] = useState('');
  const presentation = {
    draft: { detail: 'Complete the place and voice recordings before sending', label: 'Draft' },
    waiting_for_sync: {
      detail: 'Waiting for the operator device to synchronize',
      label: 'Waiting to sync',
    },
    in_field: { detail: 'Available on the operator device', label: 'In the field' },
    needs_review: { detail: 'Operator report received', label: 'Needs review' },
    completed: { detail: 'Planner review completed', label: 'Completed' },
  }[task.status];
  const dueDate = taskDueDateCopy(task);
  return (
    <article className="task">
      <div>
        <b>{task.title}</b>
        {farmId && <InstructionReview farmId={farmId} task={task} />}
        <p>{[task.place, dueDate, presentation.detail].filter(Boolean).join(' · ')}</p>
        {approvalError && <p role="alert">{approvalError}</p>}
      </div>
      {approve ? (
        <button
          className="primary"
          disabled={approving}
          onClick={async () => {
            setApproving(true);
            setApprovalError('');
            try {
              await approve();
            } catch (error) {
              setApprovalError(
                error instanceof Error ? error.message : 'The task could not be sent. Try again.',
              );
            } finally {
              setApproving(false);
            }
          }}
        >
          {approving ? 'Approving…' : 'Approve and send'}
        </button>
      ) : open ? (
        <div className="row-actions">
          <Tag>{presentation.label}</Tag>
          <button className="text" onClick={open}>
            View record
          </button>
        </div>
      ) : (
        <Tag>{presentation.label}</Tag>
      )}
    </article>
  );
}

export function Plan({
  title,
  goal,
  progress,
  next,
}: {
  title: string;
  goal: string;
  progress: number;
  next: string;
}) {
  return (
    <article className="plan">
      <h3>{title}</h3>
      <p>{goal}</p>
      <div className="bar">
        <i style={{ width: `${progress}%` }} />
      </div>
      <small>{progress}% complete</small>
      <b>Next: {next}</b>
    </article>
  );
}

export function Mini({ title, action }: { title: string; action?: () => void }) {
  return (
    <button className="mini" onClick={action} disabled={!action}>
      <b>{title}</b>
      <small>Open observation record</small>
    </button>
  );
}

export function Menu({
  setup,
  close,
  edit,
}: {
  setup: Setup;
  close: () => void;
  edit: (step: Step) => void;
}) {
  const livestock = (setup.livestock || [])
    .filter((group) => group.type)
    .map((group) => `${group.type}${group.identifier ? ` · ${group.identifier}` : ''}`);
  const production =
    [
      ...setup.crops
        .filter((crop) => crop.name)
        .map((crop) => `${crop.name}${crop.variety ? ` · ${crop.variety}` : ''}`),
      ...livestock,
    ].join(' · ') || 'No crops or livestock added';
  const items: [Step, string, string][] = [
    ['people', 'People', `${setup.planner} · ${setup.operator}`],
    ['farm', 'Farm', `${setup.location || 'Location not added'} · ${setup.water.join(' · ')}`],
    ['crops', 'Farm production', production],
    ['season', 'Season', setup.goal || 'Not added'],
    ['places', 'Places', setup.places.filter(Boolean).join(' · ') || 'Not added'],
  ];
  return (
    <div className="stack">
      <Header title={setup.farm} copy="The farm context used when planning work." />
      <div className="menu-grid">
        {items.map(([target, label, value]) => (
          <button className="setup-link" onClick={() => edit(target)} key={target}>
            <Summary label={label} value={value} />
            <span>Edit →</span>
          </button>
        ))}
      </div>
      <div className="actions">
        <button className="secondary" onClick={close}>
          Close
        </button>
      </div>
    </div>
  );
}

export function cap(value: string) {
  return value[0].toUpperCase() + value.slice(1);
}
