import type { Insight, PlannerVoiceNotice } from '../../app/types.js';
import { Heading, Tag } from '../../components/PlannerShared.js';

export function InsightsView({
  insights,
  notices,
  open,
}: {
  insights: Insight[];
  notices: PlannerVoiceNotice[];
  open: (id: string) => void;
}) {
  const drafts = insights.filter((insight) => insight.status === 'awaiting_validation');
  const validated = insights.filter((insight) => insight.status === 'validated');
  return (
    <div className="stack">
      <Heading
        eye="Planner decision required"
        title="Insights awaiting validation"
        count={`${drafts.length} drafts`}
      />
      {drafts.length ? (
        drafts.map((insight) => (
          <article className="insight insight-review-card" key={insight.id}>
            <div className="row">
              <span className="alert">Draft insight · not yet confirmed</span>
              <Tag>Validation required</Tag>
            </div>
            <h2>{insight.title}</h2>
            <p>{insight.summary}</p>
            <div className="card-meaning">
              <b>Decision pending</b>
              <span>Confirm whether this conclusion is supported by its reviewed evidence.</span>
            </div>
            <div className="row insight-card-footer">
              <small>
                Proposed from: {insight.supportLabel} · {insight.sourcePlace}
              </small>
              <button className="primary" onClick={() => open(insight.id)}>
                Validate insight
              </button>
            </div>
          </article>
        ))
      ) : (
        <article className="insight empty-state">
          <div className="row">
            <span className="alert">No insight drafts awaiting validation</span>
            <Tag>Queue clear</Tag>
          </div>
          <h2>Proposed conclusions will wait here for the planner</h2>
          <p>Drafts remain separate from validated insights until explicitly confirmed.</p>
        </article>
      )}
      <Heading
        eye="Evidence-backed conclusions"
        title="Validated insights"
        count={`${validated.length} insights`}
      />
      {validated.length ? (
        validated.map((insight) => (
          <article className="insight" key={insight.id}>
            <div className="row">
              <span className="alert">Evidence-backed insight</span>
              <Tag>{insight.operatorUpdate ? 'Sent to Uthenga' : 'Not shared'}</Tag>
            </div>
            <h2>{insight.title}</h2>
            <p>{insight.summary}</p>
            <div className="card-meaning">
              <b>What this card means</b>
              <span>A planner-confirmed conclusion derived from reviewed field evidence.</span>
            </div>
            <div className="row insight-card-footer">
              <small>
                Source: {insight.supportLabel} · {insight.sourcePlace}
              </small>
              <button className="secondary" onClick={() => open(insight.id)}>
                Open insight
              </button>
            </div>
          </article>
        ))
      ) : (
        <article className="insight">
          <div className="row">
            <span className="alert">No validated insights</span>
            <Tag>Evidence required</Tag>
          </div>
          <h2>Evidence-backed conclusions will appear here</h2>
          <p>
            A card appears only after the planner confirms a conclusion from reviewed farm work.
          </p>
        </article>
      )}
      <Heading
        eye="Planner-authored information"
        title="Updates sent to operator"
        count={`${notices.length} notices`}
      />
      {notices.length ? (
        notices.map((notice) => (
          <article className="insight notice-card" key={notice.id}>
            <div className="row">
              <span className="alert">Update · information only</span>
              <Tag>{notice.delivery === 'heard' ? 'Heard' : 'Waiting for sync'}</Tag>
            </div>
            <h2>{notice.title}</h2>
            {notice.context && <p>{notice.context}</p>}
            <div className="card-meaning">
              <b>What this card means</b>
              <span>
                A planner-authored voice message. It is not evidence, an insight, or assigned work.
              </span>
            </div>
            <audio controls src={notice.audio} aria-label={`Update: ${notice.title}`} />
          </article>
        ))
      ) : (
        <article className="insight empty-state">
          <div className="row">
            <span className="alert">No updates shared</span>
            <Tag>Information only</Tag>
          </div>
          <h2>Non-actionable voice information will appear here</h2>
          <p>Use “New update” for information. Create a task whenever the operator must act.</p>
        </article>
      )}
    </div>
  );
}
