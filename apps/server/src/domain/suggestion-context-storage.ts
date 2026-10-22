import type pg from 'pg';
import { randomUUID } from 'node:crypto';
import type { WorkState } from '@munda/contracts';

/** Suggestions must exist before tasks referencing them are written. */
export async function persistSuggestions(client: pg.PoolClient, farmId: string, state: WorkState) {
  for (const suggestion of state.plannerSuggestions) {
    await client.query(
      `INSERT INTO planner_suggestions
      (id,farm_id,plan_title,title,reason,trigger_text,instrument_kind,suggested_place,report_prompt,status,created_at,goal_statement)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
      ON CONFLICT(id) DO UPDATE SET status=EXCLUDED.status,goal_statement=EXCLUDED.goal_statement`,
      [
        suggestion.id,
        farmId,
        suggestion.planTitle,
        suggestion.title,
        suggestion.reason,
        suggestion.trigger,
        suggestion.instrumentKind,
        suggestion.suggestedPlace,
        suggestion.reportPrompt,
        suggestion.status,
        suggestion.createdAt,
        suggestion.goalStatement ?? null,
      ],
    );
    for (const [position, item] of (suggestion.tasks ?? []).entries())
      await client.query(
        `INSERT INTO suggested_plan_tasks
        (suggestion_id,id,position,title,uncertainty,report_prompt,trigger_text,suggested_place,depends_on,decision,task_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
        ON CONFLICT(suggestion_id,id) DO UPDATE SET decision=EXCLUDED.decision,task_id=EXCLUDED.task_id`,
        [
          suggestion.id,
          item.id,
          position,
          item.title,
          item.uncertainty,
          item.reportPrompt,
          item.trigger,
          item.suggestedPlace,
          item.dependsOn,
          item.decision,
          item.taskId,
        ],
      );
    for (const [position, source] of suggestion.provenance.entries())
      await client.query(
        `INSERT INTO provenance_links(id,farm_id,subject_type,subject_id,position,source_kind,source_ref)
        VALUES($1,$2,'suggestion',$3,$4,$5,$6)
        ON CONFLICT(subject_type,subject_id,position) DO UPDATE SET source_ref=EXCLUDED.source_ref,source_kind=EXCLUDED.source_kind`,
        [randomUUID(), farmId, suggestion.id, position, source.split(':')[0], source],
      );
  }
}

/** Relational read projection, updated atomically with the work write. */
export async function persistSuggestionContext(
  client: pg.PoolClient,
  farmId: string,
  state: WorkState,
) {
  for (const task of state.plannerTasks)
    await client.query(
      'UPDATE tasks SET suggestion_task_id=$2,decision_purpose=$3,voice_transcripts=$4 WHERE id=$1',
      [
        task.id,
        task.suggestionTaskId ?? null,
        task.decisionPurpose ?? null,
        task.voiceTranscripts ?? {},
      ],
    );
  for (const submission of state.submissions) {
    await client.query(
      `INSERT INTO submissions
      (id,farm_id,kind,task_id,place_id,marker_id,operator_label,actual_performer,assignment_snapshot,captured_at,place_label,weather_snapshot_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
      ON CONFLICT(id) DO UPDATE SET place_label=EXCLUDED.place_label,weather_snapshot_id=EXCLUDED.weather_snapshot_id`,
      [
        submission.id,
        farmId,
        submission.kind,
        submission.taskId,
        submission.placeId,
        null,
        submission.operatorLabel,
        submission.actualPerformer,
        submission.assignmentSnapshot,
        submission.capturedAt,
        submission.placeLabel,
        submission.weatherSnapshotId ?? null,
      ],
    );
    const t = submission.transcription;
    if (t)
      await client.query(
        `INSERT INTO submission_transcriptions
      (id,submission_id,source_audio_uri,source_language,output_language,machine_text,provider,model,created_at,confirmed_text,confirmed_by,confirmed_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
      ON CONFLICT(submission_id) DO UPDATE SET confirmed_text=EXCLUDED.confirmed_text,
        confirmed_by=EXCLUDED.confirmed_by,confirmed_at=EXCLUDED.confirmed_at,
        machine_text=EXCLUDED.machine_text`,
        [
          t.id,
          submission.id,
          t.sourceAudioUri,
          t.sourceLanguage,
          t.outputLanguage,
          t.machineText,
          t.provider,
          t.model,
          t.createdAt,
          t.confirmedText,
          t.confirmedBy,
          t.confirmedAt,
        ],
      );
  }
  for (const review of state.reviews)
    await client.query(
      `INSERT INTO reviews(id,farm_id,submission_id,evidence_sufficient,outcome,note,shared,reviewed_at,feedback_audio_uri)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(submission_id) DO UPDATE SET
      evidence_sufficient=EXCLUDED.evidence_sufficient,outcome=EXCLUDED.outcome,note=EXCLUDED.note,reviewed_at=EXCLUDED.reviewed_at,
      shared=EXCLUDED.shared,feedback_audio_uri=EXCLUDED.feedback_audio_uri`,
      [
        review.id,
        farmId,
        review.submissionId,
        review.evidenceSufficient,
        review.outcome,
        review.note,
        review.shared,
        review.reviewedAt,
        review.feedbackAudioUri,
      ],
    );
  for (const insight of state.plannerInsights) {
    await client.query(
      `INSERT INTO insights(id,farm_id,source_plan_id,title,summary,source_place,support_label,status,provider,model,farm_context_version,created_at,validated_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,'unrecorded','unrecorded',NULL,$9,$10)
      ON CONFLICT(id) DO UPDATE SET status=EXCLUDED.status,summary=EXCLUDED.summary,validated_at=EXCLUDED.validated_at`,
      [
        insight.id,
        farmId,
        insight.sourcePlanId,
        insight.title,
        insight.summary,
        insight.sourcePlace,
        insight.supportLabel,
        insight.status,
        insight.createdAt,
        insight.validatedAt,
      ],
    );
    for (const id of insight.contributingSubmissionIds)
      await client.query(
        'INSERT INTO insight_submissions(insight_id,submission_id) VALUES($1,$2) ON CONFLICT DO NOTHING',
        [insight.id, id],
      );
  }
}
