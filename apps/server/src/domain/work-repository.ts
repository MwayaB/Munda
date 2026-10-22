import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { z } from 'zod';
import type {
  Marker,
  FarmProfile,
  Plan,
  PlannerTask,
  PlannerNotice,
  PlannerInsight,
  PlannerEvidenceRequest,
  PlannerSuggestion,
  SubmissionTranscription,
  Source,
  WeatherForecast,
  WeatherSnapshot,
  SyncRequest,
  WorkState,
} from '@munda/contracts';
import { LocalSubmissionSchema, instrumentFarmPlanFor } from '@munda/contracts';
import { selectObservationWeather } from './weather-linking.js';
import { hydrateReferenceState, persistReferenceState } from './reference-state-storage.js';
import { persistSuggestionContext, persistSuggestions } from './suggestion-context-storage.js';
import type { FollowUpSuggestionContext } from '../ai/context.js';
import { InvariantError, VersionConflictError } from './farm-repository.js';
const now = () => new Date().toISOString();
const empty = (): WorkState => ({
  sources: [],
  markers: [],
  plans: [],
  templates: [],
  assignments: [],
  plannerTasks: [],
  plannerNotices: [],
  plannerInsights: [],
  plannerEvidenceRequests: [],
  plannerSuggestions: [],
  plannerSuggestionContextKey: null,
  submissions: [],
  reviews: [],
  weatherSnapshots: [],
});
export class WorkRepository {
  private states = new Map<string, WorkState>();
  private versions = new Map<string, number>();
  private snapshots = new WeakMap<object, number>();
  private baselines = new WeakMap<object, WorkState>();
  private pool: pg.Pool | null;
  private changeFeeds = new Map<
    string,
    Array<{
      cursor: number;
      entityType: string;
      entityId: string;
      operation: 'upsert' | 'delete';
      payload: unknown;
      occurredAt: string;
    }>
  >();
  private processedCommands = new Map<
    string,
    Map<string, { error: string; message: string } | null>
  >();
  constructor(
    connection: string | pg.Pool | undefined = process.env.DATABASE_URL ??
      process.env.MUNDA_DATABASE_URL,
  ) {
    this.pool =
      typeof connection === 'string'
        ? connection
          ? new pg.Pool({ connectionString: connection })
          : null
        : (connection ?? null);
  }
  private async state(farmId: string) {
    let value: WorkState;
    let version: number;
    if (this.pool) {
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
        const result = await client.query<{ state: WorkState; version: number }>(
          'SELECT state,version FROM farm_work_states WHERE farm_id = $1',
          [farmId],
        );
        const normalized = await this.hydrateNormalizedPlansAndTasks(farmId, client);
        const references = await hydrateReferenceState(client, farmId);
        value = {
          ...empty(),
          ...result.rows[0]?.state,
          ...references,
          plans: normalized.plans,
          plannerTasks: normalized.tasks,
        };
        version = result.rows[0]?.version ?? 0;
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    } else {
      value = this.states.get(farmId) ?? empty();
      version = this.versions.get(farmId) ?? 0;
    }
    if (!this.pool) {
      this.states.set(farmId, structuredClone(value));
      this.versions.set(farmId, version);
    }
    const snapshot = structuredClone(value);
    this.snapshots.set(snapshot, version);
    this.baselines.set(snapshot, structuredClone(value));
    return snapshot;
  }
  async followUpEvidence(farmId: string, submissionId: string) {
    if (this.pool) {
      const seed = await this.pool.query(
        `SELECT s.id,s.place_id,s.place_label,s.task_id,s.captured_at,
        tr.confirmed_text,t.title,t.subject,t.plan_id,p.title AS plan_title,p.goal_statement
        FROM submissions s JOIN submission_transcriptions tr ON tr.submission_id=s.id
        JOIN reviews r ON r.submission_id=s.id AND r.outcome='accepted'
        LEFT JOIN tasks t ON t.id=s.task_id LEFT JOIN plans p ON p.id=t.plan_id
        WHERE s.farm_id=$1 AND s.id=$2 AND tr.confirmed_at IS NOT NULL`,
        [farmId, submissionId],
      );
      const row = seed.rows[0];
      if (!row) return null;
      const [evidence, insights, active] = await Promise.all([
        this.pool.query(
          `SELECT s.id AS "submissionId",s.captured_at AS "capturedAt",left(tr.confirmed_text,2000) AS "confirmedText"
          FROM submissions s JOIN submission_transcriptions tr ON tr.submission_id=s.id
          JOIN reviews r ON r.submission_id=s.id AND r.outcome='accepted'
          LEFT JOIN tasks t ON t.id=s.task_id WHERE s.farm_id=$1 AND s.id<>$2
          AND (s.place_id=$3 OR ($4::uuid IS NOT NULL AND t.plan_id=$4))
          AND tr.confirmed_at IS NOT NULL ORDER BY s.captured_at DESC,s.id LIMIT 5`,
          [farmId, submissionId, row.place_id, row.plan_id],
        ),
        this.pool.query(
          `SELECT i.id,left(i.summary,1500) AS summary FROM insights i
          WHERE i.farm_id=$1 AND i.status='validated' AND
          (i.source_plan_id=$2 OR EXISTS(SELECT 1 FROM insight_submissions x JOIN submissions s ON s.id=x.submission_id
          WHERE x.insight_id=i.id AND s.place_id=$3)) ORDER BY i.created_at DESC,i.id LIMIT 3`,
          [farmId, row.plan_id, row.place_id],
        ),
        this.pool.query(
          `SELECT id,title,status FROM tasks WHERE farm_id=$1 AND status<>'completed'
          AND (place_id=$2 OR plan_id=$3) ORDER BY created_at DESC,id LIMIT 5`,
          [farmId, row.place_id, row.plan_id],
        ),
      ]);
      return {
        submission: {
          id: submissionId,
          placeLabel: row.place_label,
          capturedAt: new Date(row.captured_at).toISOString(),
          transcription: { confirmedText: row.confirmed_text },
        },
        related: {
          originatingTask: row.task_id
            ? { id: row.task_id, title: row.title, subject: row.subject }
            : null,
          plan: row.plan_id
            ? { id: row.plan_id, title: row.plan_title, goalStatement: row.goal_statement }
            : null,
          recentEvidence: evidence.rows.map((item) => ({
            ...item,
            capturedAt: new Date(item.capturedAt).toISOString(),
          })),
          validatedInsights: insights.rows,
          activeTasks: active.rows,
        } as Pick<
          FollowUpSuggestionContext,
          'originatingTask' | 'plan' | 'recentEvidence' | 'validatedInsights' | 'activeTasks'
        >,
      };
    }
    const state = await this.state(farmId);
    const submission = state.submissions.find((item) => item.id === submissionId);
    if (
      !submission ||
      !state.reviews.some(
        (item) => item.submissionId === submissionId && item.outcome === 'accepted',
      )
    )
      return null;
    const task = state.plannerTasks.find((item) => item.id === submission.taskId);
    const plan = state.plans.find((item) => item.id === task?.planId);
    const relatedTask = (id: string | null) =>
      Boolean(plan && state.plannerTasks.some((item) => item.id === id && item.planId === plan.id));
    const recentEvidence = state.submissions
      .filter(
        (item) =>
          item.id !== submissionId &&
          (item.placeId === submission.placeId || relatedTask(item.taskId)) &&
          item.transcription?.confirmedAt &&
          state.reviews.some(
            (review) => review.submissionId === item.id && review.outcome === 'accepted',
          ),
      )
      .sort((a, b) => b.capturedAt.localeCompare(a.capturedAt) || a.id.localeCompare(b.id))
      .slice(0, 5)
      .map((item) => ({
        submissionId: item.id,
        capturedAt: item.capturedAt,
        confirmedText: item.transcription!.confirmedText!.slice(0, 2000),
      }));
    return {
      submission,
      related: {
        originatingTask: task ? { id: task.id, title: task.title, subject: task.subject } : null,
        plan: plan ? { id: plan.id, title: plan.title, goalStatement: plan.goalStatement } : null,
        recentEvidence,
        validatedInsights: state.plannerInsights
          .filter(
            (item) =>
              item.status === 'validated' &&
              (item.sourcePlanId === plan?.id ||
                item.contributingSubmissionIds.some((id) =>
                  state.submissions.some((s) => s.id === id && s.placeId === submission.placeId),
                )),
          )
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .slice(0, 3)
          .map((item) => ({ id: item.id, summary: item.summary.slice(0, 1500) })),
        activeTasks: state.plannerTasks
          .filter(
            (item) =>
              item.status !== 'completed' &&
              (item.placeId === submission.placeId || relatedTask(item.id)),
          )
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .slice(0, 5)
          .map((item) => ({ id: item.id, title: item.title, status: item.status })),
      },
    };
  }
  private async hydrateNormalizedPlansAndTasks(farmId: string, client: pg.PoolClient) {
    const [plans, actions, provenance, tasks] = [
      await client.query<{
        id: string;
        farmId: string;
        goalStatement: string;
        season: string;
        title: string;
        riskNote: string | null;
        status: Plan['status'];
        source: Plan['source'];
        createdAt: Date | string;
        approvedAt: Date | string | null;
      }>(
        `SELECT id,farm_id AS "farmId",goal_statement AS "goalStatement",season,title,risk_note AS "riskNote",
                 status,source,created_at AS "createdAt",approved_at AS "approvedAt" FROM plans WHERE farm_id=$1`,
        [farmId],
      ),
      await client.query<{ planId: string; position: number; action: string }>(
        'SELECT plan_id AS "planId",position,action FROM plan_actions WHERE plan_id IN (SELECT id FROM plans WHERE farm_id=$1)',
        [farmId],
      ),
      await client.query<{
        subjectType: 'plan' | 'task';
        subjectId: string;
        position: number;
        sourceRef: string;
      }>(
        `SELECT subject_type AS "subjectType",subject_id AS "subjectId",position,source_ref AS "sourceRef"
           FROM provenance_links
          WHERE farm_id=$1 AND subject_type IN ('plan', 'task')`,
        [farmId],
      ),
      await client.query<{
        id: string;
        farmId: string;
        planId: string | null;
        planTitle: string | null;
        title: string;
        subject: string;
        instrumentKind: PlannerTask['instrumentKind'];
        dueDate: string | null;
        placeId: string;
        placeLabel: string;
        instructionAudioUri: string;
        instructionRecordingId: string;
        reportPromptAudioUri: string;
        reportPromptRecordingId: string;
        minimumPhotos: number;
        markerRequired: boolean;
        performerRequired: boolean;
        origin: PlannerTask['origin'];
        suggestionId: string | null;
        status: PlannerTask['status'];
        createdAt: Date | string;
      }>(
        `SELECT t.id,t.voice_transcripts AS "voiceTranscripts",t.farm_id AS "farmId",t.plan_id AS "planId",p.title AS "planTitle",t.title,t.subject,
                 t.instrument_kind AS "instrumentKind",t.due_date::text AS "dueDate",t.place_id AS "placeId",
                 COALESCE(pi.value, t.place_id::text) AS "placeLabel",t.instruction_audio_uri AS "instructionAudioUri",
                 t.instruction_recording_id AS "instructionRecordingId",t.report_prompt_audio_uri AS "reportPromptAudioUri",
                 t.report_prompt_recording_id AS "reportPromptRecordingId",t.minimum_photos AS "minimumPhotos",
                 t.marker_required AS "markerRequired",t.performer_required AS "performerRequired",t.origin,
                 t.suggestion_id AS "suggestionId",t.suggestion_task_id AS "suggestionTaskId",t.decision_purpose AS "decisionPurpose",t.status,t.created_at AS "createdAt"
            FROM tasks t LEFT JOIN plans p ON p.id=t.plan_id
            LEFT JOIN LATERAL (SELECT value FROM place_identifiers WHERE place_id=t.place_id AND identifier_type='local_name' AND valid_to IS NULL ORDER BY is_primary DESC LIMIT 1) pi ON true
           WHERE t.farm_id=$1`,
        [farmId],
      ),
    ];
    const iso = (value: Date | string | null) => (value ? new Date(value).toISOString() : null);
    return {
      plans: plans.rows.map((plan) => ({
        ...plan,
        actions: actions.rows
          .filter((item) => item.planId === plan.id)
          .sort((a, b) => a.position - b.position)
          .map((item) => item.action),
        provenance: provenance.rows
          .filter((item) => item.subjectType === 'plan' && item.subjectId === plan.id)
          .sort((a, b) => a.position - b.position)
          .map((item) => item.sourceRef),
        createdAt: iso(plan.createdAt)!,
        approvedAt: iso(plan.approvedAt),
      })),
      tasks: tasks.rows.map((task) => ({
        ...task,
        provenance: provenance.rows
          .filter((item) => item.subjectType === 'task' && item.subjectId === task.id)
          .sort((a, b) => a.position - b.position)
          .map((item) => item.sourceRef),
        createdAt: iso(task.createdAt)!,
      })),
    };
  }
  private async persist(
    farmId: string,
    state: WorkState,
    commandLedger: Array<{
      deviceId: string;
      command: SyncRequest['commands'][number];
      rejection: { error: string; message: string } | null;
    }> = [],
  ) {
    const expectedVersion = this.snapshots.get(state);
    if (expectedVersion === undefined)
      throw new Error('Work state mutation has no version snapshot');
    const currentVersion = this.versions.get(farmId) ?? 0;
    if (!this.pool && currentVersion !== expectedVersion)
      throw new VersionConflictError(currentVersion);
    const previous = this.baselines.get(state);
    if (!previous) throw new Error('Work state mutation has no baseline');
    const changes = this.changedEntities(previous, state);
    if (this.pool) {
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');
        const result =
          expectedVersion === 0
            ? await client.query(
                `INSERT INTO farm_work_states (farm_id,state,version,updated_at)
                 VALUES ($1,$2,1,now()) ON CONFLICT (farm_id) DO NOTHING RETURNING version`,
                [farmId, JSON.stringify(state)],
              )
            : await client.query(
                `UPDATE farm_work_states SET state=$2,version=version+1,updated_at=now()
                 WHERE farm_id=$1 AND version=$3 RETURNING version`,
                [farmId, JSON.stringify(state), expectedVersion],
              );
        if (!result.rowCount) throw new VersionConflictError(expectedVersion);
        for (const change of changes)
          await client.query(
            `INSERT INTO farm_changes(farm_id,entity_type,entity_id,operation,payload,occurred_at)
             VALUES($1,$2,$3,$4,$5,$6)`,
            [
              farmId,
              change.entityType,
              change.entityId,
              change.operation,
              JSON.stringify(change.payload),
              change.occurredAt,
            ],
          );
        for (const entry of commandLedger)
          await client.query(
            `INSERT INTO device_events(id,farm_id,device_id,aggregate_id,event_type,payload,occurred_at,acknowledged_at)
             VALUES($1,$2,$3,$2,$4,$5,$6,now()) ON CONFLICT(device_id,id) DO NOTHING`,
            [
              entry.command.commandId,
              farmId,
              entry.deviceId,
              `command.${entry.command.commandType}`,
              JSON.stringify({ command: entry.command.payload, rejection: entry.rejection }),
              entry.command.occurredAt,
            ],
          );
        await persistReferenceState(client, farmId, state, previous);
        await persistSuggestions(client, farmId, state);
        // Unrelated writes must not change entity versions or rewrite their provenance.
        const oldPlans = new Map(previous.plans.map((plan) => [plan.id, JSON.stringify(plan)]));
        const oldTasks = new Map(
          previous.plannerTasks.map((task) => [task.id, JSON.stringify(task)]),
        );
        const projections = {
          ...state,
          plans: state.plans.filter((plan) => oldPlans.get(plan.id) !== JSON.stringify(plan)),
          plannerTasks: state.plannerTasks.filter(
            (task) => oldTasks.get(task.id) !== JSON.stringify(task),
          ),
        };
        await this.persistNormalizedPlansAndTasks(client, farmId, projections);
        await persistSuggestionContext(client, farmId, projections);
        await this.persistOperatorDeliveries(client, farmId, state);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        if (error instanceof VersionConflictError) {
          // Reuse this connection: borrowing before release can exhaust the pool.
          const latest = await client.query<{ version: number }>(
            'SELECT version FROM farm_work_states WHERE farm_id=$1',
            [farmId],
          );
          throw new VersionConflictError(latest.rows[0]?.version ?? expectedVersion);
        }
        throw error;
      } finally {
        client.release();
      }
    } else {
      const feed = this.changeFeeds.get(farmId) ?? [];
      for (const change of changes)
        feed.push({ ...change, cursor: (feed.at(-1)?.cursor ?? 0) + 1 });
      this.changeFeeds.set(farmId, feed);
      for (const entry of commandLedger) {
        const key = `${farmId}:${entry.deviceId}`;
        const commands =
          this.processedCommands.get(key) ??
          new Map<string, { error: string; message: string } | null>();
        commands.set(entry.command.commandId, entry.rejection);
        this.processedCommands.set(key, commands);
      }
    }
    if (!this.pool) {
      this.states.set(farmId, structuredClone(state));
      this.versions.set(farmId, expectedVersion + 1);
    }
  }
  private changedEntities(previous: WorkState, next: WorkState) {
    const changes: Array<{
      entityType: string;
      entityId: string;
      operation: 'upsert' | 'delete';
      payload: unknown;
      occurredAt: string;
    }> = [];
    const collections: Array<[string, Array<{ id: string }>, Array<{ id: string }>]> = [
      ['marker', previous.markers, next.markers],
      ['planner_task', previous.plannerTasks, next.plannerTasks],
      ['planner_notice', previous.plannerNotices, next.plannerNotices],
      ['planner_insight', previous.plannerInsights, next.plannerInsights],
      ['evidence_request', previous.plannerEvidenceRequests, next.plannerEvidenceRequests],
      ['review', previous.reviews, next.reviews],
    ];
    for (const [entityType, before, after] of collections) {
      for (const entity of after) {
        const old = before.find((item) => item.id === entity.id);
        if (old && JSON.stringify(old) === JSON.stringify(entity)) continue;
        if (entityType === 'planner_task' && 'status' in entity && entity.status === 'draft')
          continue;
        if (
          entityType === 'planner_insight' &&
          'operatorUpdate' in entity &&
          !entity.operatorUpdate
        )
          continue;
        if (entityType === 'review' && 'shared' in entity && !entity.shared) continue;
        changes.push({
          entityType,
          entityId: entity.id,
          operation: 'upsert',
          payload: entity,
          occurredAt: now(),
        });
      }
      for (const entity of before) {
        if (!after.some((item) => item.id === entity.id))
          changes.push({
            entityType,
            entityId: entity.id,
            operation: 'delete',
            payload: null,
            occurredAt: now(),
          });
      }
    }
    return changes;
  }
  /**
   * Transitional writer for the normalized work authority. The aggregate remains available only
   * while submissions/reviews are migrated; plan/task rows are written in the same transaction as
   * the legacy compatibility state and feed so no task can be delivered without its snapshot.
   */
  private async persistNormalizedPlansAndTasks(
    client: pg.PoolClient,
    farmId: string,
    state: WorkState,
  ) {
    for (const plan of state.plans) {
      await client.query(
        `INSERT INTO plans(id,farm_id,goal_statement,season,title,risk_note,status,source,created_at,approved_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT(id) DO UPDATE SET goal_statement=EXCLUDED.goal_statement,season=EXCLUDED.season,
           title=EXCLUDED.title,risk_note=EXCLUDED.risk_note,status=EXCLUDED.status,
           approved_at=EXCLUDED.approved_at,version=plans.version+1`,
        [
          plan.id,
          farmId,
          plan.goalStatement,
          plan.season,
          plan.title,
          plan.riskNote,
          plan.status,
          plan.source,
          plan.createdAt,
          plan.approvedAt,
        ],
      );
      for (const [position, action] of plan.actions.entries())
        await client.query(
          `INSERT INTO plan_actions(plan_id,position,action) VALUES($1,$2,$3)
           ON CONFLICT(plan_id,position) DO UPDATE SET action=EXCLUDED.action`,
          [plan.id, position, action],
        );
      for (const [position, sourceRef] of plan.provenance.entries())
        await client.query(
          `INSERT INTO provenance_links(
             id,farm_id,subject_type,subject_id,position,source_kind,source_ref,metadata
           ) VALUES($1,$2,'plan',$3,$4,$5,$6,'{}'::jsonb)
           ON CONFLICT(subject_type,subject_id,position) DO UPDATE SET
             source_kind=EXCLUDED.source_kind,source_ref=EXCLUDED.source_ref,metadata=EXCLUDED.metadata`,
          [randomUUID(), farmId, plan.id, position, this.provenanceKind(sourceRef), sourceRef],
        );
    }
    for (const task of state.plannerTasks) {
      await client.query(
        `INSERT INTO tasks(id,farm_id,plan_id,suggestion_id,place_id,title,subject,instrument_kind,due_date,
           instruction_audio_uri,instruction_recording_id,report_prompt_audio_uri,report_prompt_recording_id,
           minimum_photos,marker_required,performer_required,origin,status,created_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
         ON CONFLICT(id) DO UPDATE SET plan_id=EXCLUDED.plan_id,suggestion_id=EXCLUDED.suggestion_id,
           place_id=EXCLUDED.place_id,title=EXCLUDED.title,subject=EXCLUDED.subject,
           instrument_kind=EXCLUDED.instrument_kind,due_date=EXCLUDED.due_date,
           instruction_audio_uri=EXCLUDED.instruction_audio_uri,
           instruction_recording_id=EXCLUDED.instruction_recording_id,
           report_prompt_audio_uri=EXCLUDED.report_prompt_audio_uri,
           report_prompt_recording_id=EXCLUDED.report_prompt_recording_id,
           minimum_photos=EXCLUDED.minimum_photos,marker_required=EXCLUDED.marker_required,
           performer_required=EXCLUDED.performer_required,status=EXCLUDED.status,version=tasks.version+1`,
        [
          task.id,
          farmId,
          task.planId,
          task.suggestionId,
          task.placeId,
          task.title,
          task.subject,
          task.instrumentKind,
          task.dueDate,
          task.instructionAudioUri,
          task.instructionRecordingId,
          task.reportPromptAudioUri,
          task.reportPromptRecordingId,
          task.minimumPhotos,
          task.markerRequired,
          task.performerRequired,
          task.origin,
          task.status,
          task.createdAt,
        ],
      );
      for (const [position, sourceRef] of task.provenance.entries())
        await client.query(
          `INSERT INTO provenance_links(
             id,farm_id,subject_type,subject_id,position,source_kind,source_ref,metadata
           ) VALUES($1,$2,'task',$3,$4,$5,$6,'{}'::jsonb)
           ON CONFLICT(subject_type,subject_id,position) DO UPDATE SET
             source_kind=EXCLUDED.source_kind,source_ref=EXCLUDED.source_ref,metadata=EXCLUDED.metadata`,
          [randomUUID(), farmId, task.id, position, this.provenanceKind(sourceRef), sourceRef],
        );
      if (['waiting_for_sync', 'in_field', 'needs_review', 'completed'].includes(task.status))
        await client.query(
          `INSERT INTO assignment_snapshots(task_id,snapshot,snapshot_version,assigned_at)
           VALUES($1,$2,1,$3) ON CONFLICT(task_id) DO NOTHING`,
          [
            task.id,
            JSON.stringify({
              taskId: task.id,
              planId: task.planId,
              templateId: null,
              markerId: null,
              title: task.title,
              placeId: task.placeId,
              placeLabel: task.placeLabel,
              instructionRecordingId: task.instructionRecordingId,
              instructionAudioUri: task.instructionAudioUri,
              reportPromptRecordingId: task.reportPromptRecordingId,
              reportPromptAudioUri: task.reportPromptAudioUri,
              evidence: {
                minimumPhotos: task.minimumPhotos,
                voiceRequired: true,
                markerRequired: task.markerRequired,
              },
            }),
            now(),
          ],
        );
    }
  }
  private provenanceKind(sourceRef: string) {
    const separator = sourceRef.indexOf(':');
    return separator > 0 ? sourceRef.slice(0, separator) : 'reference';
  }
  /**
   * A typed source keeps its own domain meaning, while this table gives every operator-facing
   * item the same delivery state for sync. Shared review feedback is intentionally excluded until
   * the operator protocol gains a matching acknowledgement command.
   */
  private async persistOperatorDeliveries(client: pg.PoolClient, farmId: string, state: WorkState) {
    const deliveries: Array<{
      sourceType: 'task' | 'planner_update' | 'evidence_request' | 'insight_update';
      sourceId: string;
      status: 'waiting_for_sync' | 'delivered' | 'heard';
      createdAt: string;
    }> = [
      ...state.plannerTasks
        .filter((task) => ['waiting_for_sync', 'in_field'].includes(task.status))
        .map((task) => ({
          sourceType: 'task' as const,
          sourceId: task.id,
          status:
            task.status === 'waiting_for_sync'
              ? ('waiting_for_sync' as const)
              : ('delivered' as const),
          createdAt: task.createdAt,
        })),
      ...state.plannerNotices.map((notice) => ({
        sourceType: 'planner_update' as const,
        sourceId: notice.id,
        status:
          notice.delivery === 'waiting_for_sync'
            ? ('waiting_for_sync' as const)
            : ('heard' as const),
        createdAt: notice.sharedAt,
      })),
      ...state.plannerEvidenceRequests
        .filter((request) => request.status !== 'fulfilled')
        .map((request) => ({
          sourceType: 'evidence_request' as const,
          sourceId: request.id,
          status:
            request.status === 'waiting_for_sync'
              ? ('waiting_for_sync' as const)
              : ('delivered' as const),
          createdAt: request.requestedAt,
        })),
      ...state.plannerInsights
        .filter((insight) => insight.operatorUpdate)
        .map((insight) => ({
          sourceType: 'insight_update' as const,
          sourceId: insight.id,
          status:
            insight.operatorUpdate!.delivery === 'waiting_for_sync'
              ? ('waiting_for_sync' as const)
              : ('heard' as const),
          createdAt: insight.operatorUpdate!.sharedAt,
        })),
    ];
    for (const delivery of deliveries)
      await client.query(
        `INSERT INTO operator_deliveries(id,farm_id,source_type,source_id,status,created_at,delivered_at,heard_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT(source_type,source_id) DO UPDATE SET
           status=EXCLUDED.status,
           delivered_at=COALESCE(operator_deliveries.delivered_at, EXCLUDED.delivered_at),
           heard_at=COALESCE(operator_deliveries.heard_at, EXCLUDED.heard_at)`,
        [
          randomUUID(),
          farmId,
          delivery.sourceType,
          delivery.sourceId,
          delivery.status,
          delivery.createdAt,
          delivery.status === 'waiting_for_sync' ? null : now(),
          delivery.status === 'heard' ? now() : null,
        ],
      );
  }
  async get(farmId: string) {
    return structuredClone(await this.state(farmId));
  }
  async recordFarmProjection(
    farmId: string,
    projection: {
      id: string;
      name: string;
      operatorLanguage: string;
      version: number;
      places: unknown[];
      crops: unknown[];
      livestock: unknown[];
    },
  ) {
    const payload = structuredClone(projection);
    const occurredAt = now();
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO farm_changes(farm_id,entity_type,entity_id,operation,payload,occurred_at)
         VALUES($1,'farm_profile',$1,'upsert',$2,$3)`,
        [farmId, JSON.stringify(payload), occurredAt],
      );
      return;
    }
    const feed = this.changeFeeds.get(farmId) ?? [];
    feed.push({
      cursor: (feed.at(-1)?.cursor ?? 0) + 1,
      entityType: 'farm_profile',
      entityId: farmId,
      operation: 'upsert',
      payload,
      occurredAt,
    });
    this.changeFeeds.set(farmId, feed);
  }
  async addSource(farmId: string, input: Omit<Source, 'id' | 'farmId' | 'capturedAt'>) {
    const state = await this.state(farmId);
    const source: Source = { id: randomUUID(), farmId, capturedAt: now(), ...input };
    state.sources.push(source);
    await this.persist(farmId, state);
    return structuredClone(source);
  }
  async addMarker(
    farmId: string,
    input: Omit<Marker, 'id' | 'farmId' | 'status' | 'installedAt' | 'createdAt'>,
  ) {
    const state = await this.state(farmId);
    const marker: Marker = {
      id: randomUUID(),
      farmId,
      status: 'planned',
      installedAt: null,
      createdAt: now(),
      ...input,
    };
    state.markers.push(marker);
    await this.persist(farmId, state);
    return structuredClone(marker);
  }
  async activateMarker(farmId: string, markerId: string) {
    const state = await this.state(farmId);
    const marker = state.markers.find((x) => x.id === markerId);
    if (!marker) throw new Error('Marker not found');
    marker.status = 'active';
    marker.installedAt = now();
    await this.persist(farmId, state);
    return structuredClone(marker);
  }
  async addPlan(
    farmId: string,
    input: Omit<Plan, 'id' | 'farmId' | 'status' | 'createdAt' | 'approvedAt'>,
  ) {
    const state = await this.state(farmId);
    const plan: Plan = {
      id: randomUUID(),
      farmId,
      status: input.source === 'ai_suggested' ? 'draft' : 'approved',
      createdAt: now(),
      approvedAt: input.source === 'ai_suggested' ? null : now(),
      ...input,
    };
    state.plans.push(plan);
    await this.persist(farmId, state);
    return structuredClone(plan);
  }
  async approvePlan(farmId: string, planId: string) {
    const state = await this.state(farmId);
    const plan = state.plans.find((x) => x.id === planId);
    if (!plan) throw new Error('Plan not found');
    if (plan.status !== 'draft') throw new Error('Only draft plans can be approved');
    plan.status = 'approved';
    plan.approvedAt = now();
    await this.persist(farmId, state);
    return structuredClone(plan);
  }
  async addPlanAction(farmId: string, planId: string, action: string) {
    const state = await this.state(farmId);
    const plan = state.plans.find((candidate) => candidate.id === planId);
    if (!plan) throw new Error('Plan not found');
    if (!plan.actions.includes(action)) {
      plan.actions.push(action);
      await this.persist(farmId, state);
    }
    return structuredClone(plan);
  }
  async addPlannerTask(
    farmId: string,
    input: Omit<PlannerTask, 'id' | 'farmId' | 'status' | 'createdAt'>,
  ) {
    return (await this.addPlannerTasks(farmId, [input]))[0];
  }
  async addPlannerTasks(
    farmId: string,
    inputs: Array<Omit<PlannerTask, 'id' | 'farmId' | 'status' | 'createdAt'>>,
  ) {
    const state = await this.state(farmId);
    for (const input of inputs) {
      if (input.origin === 'ai_suggested') {
        if (!input.suggestionId || !input.provenance.length)
          throw new InvariantError('AI-suggested tasks require suggestion identity and provenance');
        const suggestion = state.plannerSuggestions.find(
          (item) => item.id === input.suggestionId && item.status !== 'dismissed',
        );
        if (!suggestion)
          throw new InvariantError('AI task drafting requires an available suggestion');
        const proposed = suggestion.tasks?.find((item) => item.id === input.suggestionTaskId);
        if (proposed?.instrumentKind && input.instrumentKind !== proposed.instrumentKind)
          throw new InvariantError('Prepared task must retain the suggested instrument kind');
        if (suggestion.tasks?.some((item) => item.decision === 'undecided'))
          throw new InvariantError('Accept or dismiss every proposed task before preparing work');
        if (suggestion.tasks && (!proposed || proposed.decision !== 'accepted'))
          throw new InvariantError('Accept the proposed task before preparing it');
        if (
          state.plannerTasks.some(
            (task) =>
              task.suggestionId === suggestion.id &&
              (task.suggestionTaskId ?? null) === (input.suggestionTaskId ?? null),
          )
        )
          throw new InvariantError('A task already exists for this suggestion');
        if (JSON.stringify(input.provenance) !== JSON.stringify(suggestion.provenance))
          throw new InvariantError('AI task provenance must match the saved suggestion');
        if (
          inputs.filter(
            (item) =>
              item.suggestionId === suggestion.id &&
              (item.suggestionTaskId ?? null) === (input.suggestionTaskId ?? null),
          ).length > 1
        )
          throw new InvariantError('A suggestion can only create one task');
      }
    }
    const preparationPlans = new Map<string, Plan>();
    const preparedInputs = inputs.map((input) => {
      if (input.origin !== 'ai_suggested') return input;
      const suggestion = state.plannerSuggestions.find((item) => item.id === input.suggestionId)!;
      const accepted = suggestion.tasks?.filter((item) => item.decision === 'accepted');
      const proposed = accepted?.find((item) => item.id === input.suggestionTaskId);
      let plan =
        preparationPlans.get(suggestion.id) ??
        state.plans.find(
          (candidate) =>
            candidate.id ===
            state.plannerTasks.find((task) => task.suggestionId === suggestion.id)?.planId,
        );
      if ((accepted?.length ?? 1) > 1 && !plan) {
        plan = {
          id: randomUUID(),
          farmId,
          title: suggestion.planTitle,
          goalStatement: suggestion.goalStatement || suggestion.reason,
          season: 'Current planning period',
          actions: accepted!.map((item) => item.title),
          riskNote: null,
          source: 'ai_suggested',
          provenance: suggestion.provenance,
          status: 'draft',
          createdAt: now(),
          approvedAt: null,
        };
        state.plans.push(plan);
        preparationPlans.set(suggestion.id, plan);
      }
      return {
        ...input,
        planId: plan?.id ?? null,
        planTitle: plan?.title ?? null,
        decisionPurpose: [suggestion.goalStatement, suggestion.reason, proposed?.uncertainty]
          .filter(Boolean)
          .join('\n\n'),
      };
    });
    const tasks: PlannerTask[] = preparedInputs.map((input) => ({
      id: randomUUID(),
      farmId,
      status: input.origin === 'ai_suggested' ? 'draft' : 'waiting_for_sync',
      createdAt: now(),
      ...input,
    }));
    state.plannerTasks.push(...tasks);
    for (const task of tasks) {
      if (task.origin === 'ai_suggested') {
        const suggestion = state.plannerSuggestions.find((item) => item.id === task.suggestionId)!;
        suggestion.status = 'saved';
        const proposed = suggestion.tasks?.find((item) => item.id === task.suggestionTaskId);
        if (proposed) proposed.taskId = task.id;
      }
    }
    await this.persist(farmId, state);
    return structuredClone(tasks);
  }
  async approvePlannerTask(farmId: string, taskId: string) {
    const state = await this.state(farmId);
    const task = state.plannerTasks.find((candidate) => candidate.id === taskId);
    if (!task) throw new Error('Planner task not found');
    if (task.status !== 'draft') throw new InvariantError('Only draft tasks can be approved');
    if (task.origin !== 'ai_suggested' || !task.suggestionId || !task.provenance.length)
      throw new InvariantError('Only provenance-bearing AI drafts use this approval path');
    const suggestion = state.plannerSuggestions.find((item) => item.id === task.suggestionId);
    const proposed = suggestion?.tasks?.find((item) => item.id === task.suggestionTaskId);
    if (
      proposed?.dependsOn.some((id) => {
        const prerequisite = suggestion!.tasks!.find((item) => item.id === id);
        return !state.plannerTasks.some(
          (item) => item.id === prerequisite?.taskId && item.status === 'completed',
        );
      })
    )
      throw new InvariantError('Complete and review prerequisite tasks before approving this task');
    if (task.planId) {
      const plan = state.plans.find((candidate) => candidate.id === task.planId);
      if (!plan) throw new InvariantError('Draft task plan was not found');
      if (plan.status === 'draft') {
        plan.status = 'approved';
        plan.approvedAt = now();
      }
      if (plan.status !== 'approved') throw new InvariantError('Task plan is not approved');
    }
    task.status = 'waiting_for_sync';
    await this.persist(farmId, state);
    return structuredClone(task);
  }
  async addPlannerNotice(
    farmId: string,
    input: Omit<PlannerNotice, 'id' | 'farmId' | 'sharedAt' | 'delivery'>,
  ) {
    const state = await this.state(farmId);
    const notice: PlannerNotice = {
      id: randomUUID(),
      farmId,
      sharedAt: now(),
      delivery: 'waiting_for_sync',
      ...input,
    };
    state.plannerNotices.push(notice);
    await this.persist(farmId, state);
    return structuredClone(notice);
  }
  async reportForPlannerTask(farmId: string, taskId: string) {
    const state = await this.state(farmId);
    const submission = state.submissions.find(
      (candidate) => candidate.kind === 'assigned' && candidate.taskId === taskId,
    );
    return submission ? structuredClone(submission) : null;
  }
  async reportById(farmId: string, submissionId: string) {
    const state = await this.state(farmId);
    const submission = state.submissions.find((candidate) => candidate.id === submissionId);
    return submission ? structuredClone(submission) : null;
  }
  async recordSubmissionTranscription(
    farmId: string,
    submissionId: string,
    input: Pick<
      SubmissionTranscription,
      | 'sourceAudioUri'
      | 'sourceLanguage'
      | 'outputLanguage'
      | 'machineText'
      | 'provider'
      | 'model'
      | 'transcribedBy'
    >,
  ) {
    const state = await this.state(farmId);
    const submission = state.submissions.find((candidate) => candidate.id === submissionId);
    if (!submission) throw new Error('Submission not found');
    if (submission.transcription) return structuredClone(submission.transcription);
    const sourceVoice = submission.media.find(
      (item) => item.kind === 'voice' && item.uri === input.sourceAudioUri,
    );
    if (!sourceVoice)
      throw new InvariantError('Transcription source must be voice evidence on the report');
    submission.transcription = {
      id: randomUUID(),
      ...input,
      createdAt: now(),
      confirmedText: null,
      confirmedBy: null,
      confirmedAt: null,
    };
    await this.persist(farmId, state);
    return structuredClone(submission.transcription);
  }
  async savePlannerVoiceTranscript(
    farmId: string,
    taskId: string,
    kind: 'instructions' | 'evidence',
    transcript: SubmissionTranscription,
  ) {
    const state = await this.state(farmId);
    const task = state.plannerTasks.find((item) => item.id === taskId);
    if (!task) throw new InvariantError('Task not found');
    const audio = kind === 'instructions' ? task.instructionAudioUri : task.reportPromptAudioUri;
    if (transcript.sourceAudioUri !== audio)
      throw new InvariantError('Transcript must match the current recording');
    if (!transcript.confirmedAt && task.voiceTranscripts?.[kind])
      return structuredClone(task.voiceTranscripts[kind]!);
    task.voiceTranscripts = { ...task.voiceTranscripts, [kind]: transcript };
    await this.persist(farmId, state);
    return transcript;
  }
  async confirmSubmissionTranscription(
    farmId: string,
    submissionId: string,
    input: { confirmedText: string; confirmedBy: string },
  ) {
    const state = await this.state(farmId);
    const submission = state.submissions.find((candidate) => candidate.id === submissionId);
    if (!submission) throw new Error('Submission not found');
    if (!submission.transcription) throw new InvariantError('Submission has not been transcribed');
    submission.transcription.confirmedText = input.confirmedText;
    submission.transcription.confirmedBy = input.confirmedBy;
    submission.transcription.confirmedAt = now();
    await this.persist(farmId, state);
    return structuredClone(submission.transcription);
  }
  async completeReviewedSubmission(
    farmId: string,
    submissionId: string,
    confirmation?: { confirmedText: string; confirmedBy: string },
    farm?: Pick<FarmProfile, 'id' | 'countryCode' | 'locality' | 'places'>,
  ) {
    const state = await this.state(farmId);
    const submission = state.submissions.find((candidate) => candidate.id === submissionId);
    if (!submission) throw new Error('Submission not found');
    const transcription = submission.transcription;
    if (confirmation) {
      if (!transcription) throw new InvariantError('Submission has not been transcribed');
      transcription.confirmedText = confirmation.confirmedText;
      transcription.confirmedBy = confirmation.confirmedBy;
      transcription.confirmedAt = now();
    }
    if (!transcription?.confirmedText || !transcription.confirmedAt || !transcription.confirmedBy)
      throw new InvariantError('The report transcription requires human confirmation');
    const task = submission.taskId
      ? state.plannerTasks.find((candidate) => candidate.id === submission.taskId)
      : undefined;
    if (task) task.status = 'completed';
    // A completed review pins historical provenance, including an explicit absence of weather.
    if (!state.reviews.some((review) => review.submissionId === submission.id))
      submission.weatherSnapshotId = selectObservationWeather(
        submission,
        task,
        state.weatherSnapshots,
        farm,
      );
    if (!state.reviews.some((review) => review.submissionId === submission.id))
      state.reviews.push({
        id: randomUUID(),
        farmId,
        submissionId: submission.id,
        evidenceSufficient: true,
        outcome: 'accepted',
        note: null,
        shared: false,
        feedbackAudioUri: null,
        reviewedAt: now(),
      });
    let completedPlan: Plan | null = null;
    if (task?.planId) {
      const plan = state.plans.find((candidate) => candidate.id === task.planId);
      const planTasks = state.plannerTasks.filter((candidate) => candidate.planId === task.planId);
      if (
        plan &&
        planTasks.length &&
        planTasks.every((candidate) => candidate.status === 'completed') &&
        !state.plannerSuggestions.some(
          (suggestion) =>
            planTasks.some((candidate) => candidate.suggestionId === suggestion.id) &&
            suggestion.tasks?.some(
              (item) =>
                item.decision !== 'dismissed' &&
                !state.plannerTasks.some(
                  (candidate) => candidate.id === item.taskId && candidate.status === 'completed',
                ),
            ),
        )
      ) {
        plan.status = 'completed';
        completedPlan = plan;
      }
    }
    await this.persist(farmId, state);
    return {
      submission: structuredClone(submission),
      task: task ? structuredClone(task) : null,
      completedPlan: completedPlan ? structuredClone(completedPlan) : null,
    };
  }
  async storeGeneratedInsight(
    farmId: string,
    input: Omit<
      PlannerInsight,
      'id' | 'farmId' | 'status' | 'createdAt' | 'validatedAt' | 'operatorUpdate'
    >,
  ) {
    const state = await this.state(farmId);
    const existing = state.plannerInsights.find((item) => item.sourcePlanId === input.sourcePlanId);
    if (existing) return structuredClone(existing);
    const insight: PlannerInsight = {
      id: randomUUID(),
      farmId,
      ...input,
      status: 'awaiting_validation',
      createdAt: now(),
      validatedAt: null,
      operatorUpdate: null,
    };
    state.plannerInsights.push(insight);
    await this.persist(farmId, state);
    return structuredClone(insight);
  }
  async validatePlannerInsight(farmId: string, insightId: string) {
    const state = await this.state(farmId);
    const insight = state.plannerInsights.find((candidate) => candidate.id === insightId);
    if (!insight) throw new Error('Planner insight not found');
    insight.status = 'validated';
    insight.validatedAt = now();
    await this.persist(farmId, state);
    return structuredClone(insight);
  }
  async sharePlannerInsight(
    farmId: string,
    insightId: string,
    input: { title: string; context: string; audioUri: string; recordingId: string },
  ) {
    const state = await this.state(farmId);
    const insight = state.plannerInsights.find((candidate) => candidate.id === insightId);
    if (!insight) throw new Error('Planner insight not found');
    if (insight.status !== 'validated') throw new Error('Only validated insights can be shared');
    insight.operatorUpdate = {
      ...input,
      sharedAt: now(),
      delivery: 'waiting_for_sync',
    };
    await this.persist(farmId, state);
    return structuredClone(insight);
  }
  async requestPlannerEvidence(
    farmId: string,
    taskId: string,
    input: { reason: string; guidanceAudioUri: string; recordingId: string },
  ) {
    const state = await this.state(farmId);
    const task = state.plannerTasks.find((candidate) => candidate.id === taskId);
    if (!task) throw new Error('Planner task not found');
    const request: PlannerEvidenceRequest = {
      id: randomUUID(),
      farmId,
      taskId,
      submissionId: null,
      ...input,
      requestedAt: now(),
      status: 'waiting_for_sync',
    };
    task.status = 'waiting_for_sync';
    state.plannerEvidenceRequests.push(request);
    await this.persist(farmId, state);
    return { request: structuredClone(request), task: structuredClone(task) };
  }
  async requestPlannerEvidenceForSubmission(
    farmId: string,
    submissionId: string,
    input: { reason: string; guidanceAudioUri: string; recordingId: string },
  ) {
    const state = await this.state(farmId);
    if (!state.submissions.some((submission) => submission.id === submissionId))
      throw new Error('Submission not found');
    const request: PlannerEvidenceRequest = {
      id: randomUUID(),
      farmId,
      taskId: null,
      submissionId,
      ...input,
      requestedAt: now(),
      status: 'waiting_for_sync',
    };
    state.plannerEvidenceRequests.push(request);
    await this.persist(farmId, state);
    return { request: structuredClone(request), task: null };
  }
  async ensureInstrumentSuggestion(
    farmId: string,
    context: Parameters<typeof instrumentFarmPlanFor>[0],
  ) {
    const state = await this.state(farmId);
    const source = 'built-in:instrument-farm-v1';
    if (state.plannerSuggestions.some((item) => item.provenance.includes(source))) return;
    const plan = instrumentFarmPlanFor(context);
    // Preserve work created through the previous instrumentation wizard.
    if (state.plannerTasks.some((task) => task.planTitle === plan.title)) return;
    const tasks = plan.items.map((item) => ({
      id: item.id,
      title: item.title,
      uncertainty: item.purpose,
      reportPrompt: item.use,
      trigger: item.conditional || 'When the farm is ready',
      suggestedPlace: 'Choose an existing farm place',
      dependsOn: [],
      decision: 'undecided' as const,
      taskId: null,
      instrumentKind: item.kind,
      fabrication: item.fabrication,
      use: item.use,
      sources: item.guideUrl
        ? [
            {
              id: randomUUID(),
              farmId,
              title: item.guideLabel || 'Fabrication guidance',
              url: item.guideUrl,
              notes: item.fabrication,
              capturedAt: now(),
            },
          ]
        : [],
    }));
    state.sources.push(...tasks.flatMap((task) => task.sources));
    state.plannerSuggestions.push({
      id: randomUUID(),
      farmId,
      planTitle: plan.title,
      goalStatement: plan.goal,
      title: plan.title,
      reason: plan.goal,
      trigger: 'Farm setup',
      instrumentKind: null,
      suggestedPlace: 'Choose an existing farm place',
      reportPrompt: 'Describe and photograph the installed instrument.',
      provenance: [
        source,
        ...tasks.flatMap((task) => task.sources.map((item) => `source:${item.id}`)),
      ],
      status: 'awaiting_review',
      createdAt: now(),
      tasks,
    });
    await this.persist(farmId, state);
  }
  async storePlannerSuggestions(
    farmId: string,
    contextKey: string,
    suggestions: Array<Omit<PlannerSuggestion, 'id' | 'farmId' | 'status' | 'createdAt'>>,
  ) {
    const state = await this.state(farmId);
    const existing = state.plannerSuggestions.filter(
      (suggestion) =>
        suggestion.status === 'awaiting_review' &&
        suggestion.provenance.some((value) => value.startsWith('reviewed-task:')),
    );
    if (existing.length && state.plannerSuggestionContextKey === contextKey)
      return structuredClone(existing);
    if (state.plannerSuggestionContextKey !== contextKey)
      state.plannerSuggestions.forEach((suggestion) => {
        if (
          suggestion.status === 'awaiting_review' &&
          suggestion.provenance.some((value) => value.startsWith('reviewed-task:'))
        )
          suggestion.status = 'dismissed';
      });
    const created: PlannerSuggestion[] = suggestions.map((suggestion) => ({
      id: randomUUID(),
      farmId,
      ...suggestion,
      status: 'awaiting_review',
      createdAt: now(),
    }));
    state.plannerSuggestions.push(...created);
    state.plannerSuggestionContextKey = contextKey;
    await this.persist(farmId, state);
    return structuredClone(created);
  }
  async decidePlannerSuggestion(
    farmId: string,
    suggestionId: string,
    decision: 'saved' | 'dismissed',
  ) {
    const state = await this.state(farmId);
    const suggestion = state.plannerSuggestions.find((item) => item.id === suggestionId);
    if (!suggestion) throw new Error('Planner suggestion not found');
    if (
      suggestion.status === 'saved' &&
      decision === 'dismissed' &&
      !state.plannerTasks.some((task) => task.suggestionId === suggestion.id)
    ) {
      suggestion.status = 'dismissed';
      await this.persist(farmId, state);
      return structuredClone(suggestion);
    }
    if (suggestion.status !== 'awaiting_review')
      throw new InvariantError('Only suggestions awaiting review can be decided');
    suggestion.status = decision;
    await this.persist(farmId, state);
    return structuredClone(suggestion);
  }
  async decideSuggestedTask(
    farmId: string,
    suggestionId: string,
    itemId: string,
    decision: 'accepted' | 'dismissed',
  ) {
    const state = await this.state(farmId);
    const suggestion = state.plannerSuggestions.find((item) => item.id === suggestionId);
    const item = suggestion?.tasks?.find((task) => task.id === itemId);
    if (!suggestion || suggestion.status === 'dismissed' || !item)
      throw new InvariantError('Suggested task is not available');
    if (item.taskId) throw new InvariantError('This task has already been prepared');
    if (state.plannerTasks.some((task) => task.suggestionId === suggestionId))
      throw new InvariantError('Decisions are final once preparation has been saved');
    if (
      decision === 'accepted' &&
      item.dependsOn.some(
        (id) => suggestion.tasks!.find((task) => task.id === id)?.decision === 'dismissed',
      )
    )
      throw new InvariantError('Accept the prerequisite tasks first');
    if (
      decision === 'dismissed' &&
      suggestion.tasks!.some(
        (task) => task.dependsOn.includes(itemId) && task.decision === 'accepted',
      )
    )
      throw new InvariantError('Dismiss dependent tasks first');
    item.decision = decision;
    if (suggestion.tasks!.every((task) => task.decision === 'dismissed'))
      suggestion.status = 'dismissed';
    await this.persist(farmId, state);
    return structuredClone(suggestion);
  }
  async storeReviewSuggestion(
    farmId: string,
    suggestion: Omit<PlannerSuggestion, 'id' | 'farmId' | 'status' | 'createdAt'>,
  ) {
    const state = await this.state(farmId);
    const submissionSource = suggestion.provenance.find((value) =>
      value.startsWith('confirmed-submission:'),
    );
    const existing = state.plannerSuggestions.find((item) =>
      Boolean(submissionSource && item.provenance.includes(submissionSource)),
    );
    if (existing) return structuredClone(existing);
    const created: PlannerSuggestion = {
      id: randomUUID(),
      farmId,
      ...suggestion,
      status: 'awaiting_review',
      createdAt: now(),
    };
    state.plannerSuggestions.push(created);
    await this.persist(farmId, state);
    return structuredClone(created);
  }
  async addWeatherSnapshot(farmId: string, forecast: WeatherForecast) {
    const state = await this.state(farmId);
    const existing = state.weatherSnapshots.find(
      (item) =>
        item.provider === forecast.source.provider &&
        item.model === forecast.source.model &&
        item.retrievedAt === forecast.source.retrievedAt,
    );
    if (existing) return structuredClone(existing);
    const snapshot: WeatherSnapshot = {
      id: randomUUID(),
      farmId,
      provider: forecast.source.provider,
      model: forecast.source.model,
      issueTime: forecast.source.retrievedAt,
      validFrom: forecast.days[0]!.date,
      validTo: forecast.days.at(-1)!.date,
      retrievedAt: forecast.source.retrievedAt,
      forecast,
    };
    state.weatherSnapshots.push(snapshot);
    await this.persist(farmId, state);
    return structuredClone(snapshot);
  }
  async sync(farmId: string, request: SyncRequest) {
    const state = await this.state(farmId);
    const submissions = [...request.submissions];
    const acknowledgements = {
      plannerTaskIds: [...request.acknowledgedPlannerTaskIds],
      plannerNoticeIds: [...request.heardPlannerNoticeIds],
      plannerInsightIds: [...request.heardPlannerInsightIds],
      evidenceRequestIds: [...request.acknowledgedEvidenceRequestIds],
    };
    const processedCommandIds: string[] = [];
    const rejectedOperations: Array<{ commandId: string; error: string; message: string }> = [];
    const pendingCommands: SyncRequest['commands'] = [];
    const commandLedger: Array<{
      deviceId: string;
      command: SyncRequest['commands'][number];
      rejection: { error: string; message: string } | null;
    }> = [];
    const submissionCommands = new Map<string, SyncRequest['commands'][number]>();
    if (request.commands.length && !request.deviceId)
      throw new InvariantError('deviceId is required when sync commands are supplied');
    for (const command of request.commands) {
      const previousResult = await this.processedCommandResult(
        farmId,
        request.deviceId!,
        command.commandId,
      );
      if (previousResult !== undefined) {
        if (previousResult)
          rejectedOperations.push({ commandId: command.commandId, ...previousResult });
        else processedCommandIds.push(command.commandId);
        continue;
      }
      try {
        if (command.commandType === 'submit_observation') {
          const submission = LocalSubmissionSchema.parse(command.payload.submission);
          submissions.push(submission);
          submissionCommands.set(submission.id, command);
        } else {
          const id = z.string().uuid().parse(command.payload.id);
          if (command.commandType === 'acknowledge_task') {
            if (!state.plannerTasks.some((item) => item.id === id))
              throw new Error('Planner task not found');
            acknowledgements.plannerTaskIds.push(id);
          } else if (command.commandType === 'hear_notice') {
            if (!state.plannerNotices.some((item) => item.id === id))
              throw new Error('Planner notice not found');
            acknowledgements.plannerNoticeIds.push(id);
          } else if (command.commandType === 'hear_insight') {
            if (!state.plannerInsights.some((item) => item.id === id && item.operatorUpdate))
              throw new Error('Planner insight update not found');
            acknowledgements.plannerInsightIds.push(id);
          } else {
            if (!state.plannerEvidenceRequests.some((item) => item.id === id))
              throw new Error('Evidence request not found');
            acknowledgements.evidenceRequestIds.push(id);
          }
        }
        pendingCommands.push(command);
      } catch (error) {
        const rejection = {
          commandId: command.commandId,
          error: 'invalid_command',
          message: error instanceof Error ? error.message : 'Command was not valid',
        };
        rejectedOperations.push(rejection);
        commandLedger.push({ deviceId: request.deviceId!, command, rejection });
      }
    }
    const acknowledged: string[] = [];
    for (const id of acknowledgements.plannerTaskIds) {
      const task = state.plannerTasks.find((candidate) => candidate.id === id);
      if (task?.status === 'waiting_for_sync') task.status = 'in_field';
    }
    for (const id of acknowledgements.plannerNoticeIds) {
      const notice = state.plannerNotices.find((candidate) => candidate.id === id);
      if (notice) notice.delivery = 'heard';
    }
    for (const id of acknowledgements.plannerInsightIds) {
      const insight = state.plannerInsights.find((candidate) => candidate.id === id);
      if (insight?.operatorUpdate) insight.operatorUpdate.delivery = 'heard';
    }
    for (const id of acknowledgements.evidenceRequestIds) {
      const request = state.plannerEvidenceRequests.find((candidate) => candidate.id === id);
      if (request?.status === 'waiting_for_sync') request.status = 'in_field';
    }
    for (const item of submissions) {
      if (item.farmId !== farmId) throw new Error('Submission farm does not match sync target');
      if (
        item.kind === 'assigned' &&
        item.taskId &&
        !state.assignments.some((task) => task.id === item.taskId) &&
        !state.plannerTasks.some((task) => task.id === item.taskId)
      ) {
        const command = submissionCommands.get(item.id);
        if (!command) throw new Error('Assigned task not found');
        const rejection = {
          commandId: command.commandId,
          error: 'assigned_task_not_found',
          message: 'Assigned task not found',
        };
        rejectedOperations.push(rejection);
        commandLedger.push({ deviceId: request.deviceId!, command, rejection });
        pendingCommands.splice(pendingCommands.indexOf(command), 1);
        continue;
      }
      if (!state.submissions.some((x) => x.id === item.id)) {
        state.submissions.push({ ...item, weatherSnapshotId: null, syncState: 'acknowledged' });
        if (item.kind === 'assigned' && item.taskId) {
          const plannerTask = state.plannerTasks.find((candidate) => candidate.id === item.taskId);
          if (plannerTask) {
            plannerTask.status = 'needs_review';
            state.plannerEvidenceRequests.forEach((request) => {
              if (request.taskId === plannerTask.id && request.status !== 'fulfilled')
                request.status = 'fulfilled';
            });
          }
        }
      }
      acknowledged.push(item.id);
    }
    commandLedger.push(
      ...pendingCommands.map((command) => ({
        deviceId: request.deviceId!,
        command,
        rejection: null,
      })),
    );
    await this.persist(farmId, state, commandLedger);
    for (const command of pendingCommands) {
      processedCommandIds.push(command.commandId);
    }
    const page = await this.readChanges(farmId, request.cursor, request.limit);
    return {
      protocolVersion: 1 as const,
      processedCommandIds,
      acknowledgedCommandIds: processedCommandIds,
      rejectedOperations,
      changes: page.changes,
      nextCursor: page.nextCursor,
      hasMore: page.hasMore,
      acknowledged,
      assignments: structuredClone(
        state.assignments.filter((task) => !state.submissions.some((s) => s.taskId === task.id)),
      ),
      plannerTasks: structuredClone(
        state.plannerTasks.filter((task) => ['waiting_for_sync', 'in_field'].includes(task.status)),
      ),
      plannerNotices: structuredClone(
        state.plannerNotices.filter((notice) => notice.delivery === 'waiting_for_sync'),
      ),
      plannerInsightUpdates: structuredClone(
        state.plannerInsights
          .filter((insight) => insight.operatorUpdate?.delivery === 'waiting_for_sync')
          .map((insight) => ({ insightId: insight.id, update: insight.operatorUpdate! })),
      ),
      evidenceRequests: structuredClone(
        state.plannerEvidenceRequests.filter((request) => request.status !== 'fulfilled'),
      ),
      reviews: structuredClone(state.reviews.filter((review) => review.shared)),
      serverTime: now(),
    };
  }
  private async processedCommandResult(farmId: string, deviceId: string, commandId: string) {
    if (this.pool) {
      const result = await this.pool.query<{
        payload: { rejection?: { error: string; message: string } | null };
      }>('SELECT payload FROM device_events WHERE farm_id=$1 AND device_id=$2 AND id=$3', [
        farmId,
        deviceId,
        commandId,
      ]);
      if (!result.rows[0]) return undefined;
      return result.rows[0].payload.rejection ?? null;
    }
    return this.processedCommands.get(`${farmId}:${deviceId}`)?.get(commandId);
  }
  private async readChanges(farmId: string, cursor: number, limit: number) {
    if (this.pool) {
      const result = await this.pool.query<{
        cursor: string;
        entityType: string;
        entityId: string;
        operation: 'upsert' | 'delete';
        payload: unknown;
        occurredAt: Date | string;
      }>(
        `SELECT cursor::text,"entity_type" AS "entityType","entity_id" AS "entityId",operation,payload,"occurred_at" AS "occurredAt"
         FROM farm_changes WHERE farm_id=$1 AND cursor>$2 ORDER BY cursor LIMIT $3`,
        [farmId, cursor, limit + 1],
      );
      const hasMore = result.rows.length > limit;
      const rows = result.rows.slice(0, limit).map((row) => ({
        ...row,
        cursor: Number(row.cursor),
        occurredAt: new Date(row.occurredAt).toISOString(),
      }));
      return { changes: rows, nextCursor: rows.at(-1)?.cursor ?? cursor, hasMore };
    }
    const available = (this.changeFeeds.get(farmId) ?? []).filter((item) => item.cursor > cursor);
    const changes = available.slice(0, limit);
    return {
      changes: structuredClone(changes),
      nextCursor: changes.at(-1)?.cursor ?? cursor,
      hasMore: available.length > limit,
    };
  }
}
