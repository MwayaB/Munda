import * as SQLite from 'expo-sqlite';
import type { AssignedTask, LocalSubmission, Review } from '@munda/contracts';

let databasePromise: Promise<SQLite.SQLiteDatabase> | undefined;

function getDatabase() {
  databasePromise ??= SQLite.openDatabaseAsync('munda-operator.db');
  return databasePromise;
}

export async function initialiseStorage() {
  const database = await getDatabase();
  await database.execAsync(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS assigned_tasks (id TEXT PRIMARY KEY NOT NULL, snapshot_json TEXT NOT NULL, received_at TEXT NOT NULL, completed_at TEXT);
    CREATE TABLE IF NOT EXISTS field_submissions (id TEXT PRIMARY KEY NOT NULL, task_id TEXT, submission_json TEXT NOT NULL, sync_state TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sync_events (id TEXT PRIMARY KEY NOT NULL, aggregate_id TEXT NOT NULL, event_type TEXT NOT NULL, payload_json TEXT NOT NULL, created_at TEXT NOT NULL, acknowledged_at TEXT);
    CREATE TABLE IF NOT EXISTS operator_updates (id TEXT PRIMARY KEY NOT NULL, update_json TEXT NOT NULL, received_at TEXT NOT NULL, opened_at TEXT);
    CREATE TABLE IF NOT EXISTS sync_runs (id TEXT PRIMARY KEY NOT NULL, connection_type TEXT NOT NULL, acknowledged_bytes INTEGER NOT NULL, duration_ms INTEGER NOT NULL, completed_at TEXT NOT NULL);
  `);
}

export async function storeAssignment(task: AssignedTask) {
  const database = await getDatabase();
  await database.runAsync(
    'INSERT OR IGNORE INTO assigned_tasks (id, snapshot_json, received_at) VALUES (?, ?, ?)',
    task.id,
    JSON.stringify(task),
    new Date().toISOString(),
  );
}

export async function listOpenAssignments(): Promise<AssignedTask[]> {
  const database = await getDatabase();
  const rows = await database.getAllAsync<{ snapshot_json: string }>(
    'SELECT snapshot_json FROM assigned_tasks WHERE completed_at IS NULL ORDER BY received_at',
  );
  return rows.map((row) => JSON.parse(row.snapshot_json) as AssignedTask);
}

export async function saveSubmission(submission: LocalSubmission) {
  const database = await getDatabase();
  await database.withTransactionAsync(async () => {
    await database.runAsync(
      'INSERT INTO field_submissions (id, task_id, submission_json, sync_state, created_at) VALUES (?, ?, ?, ?, ?)',
      submission.id,
      submission.taskId,
      JSON.stringify(submission),
      submission.syncState,
      submission.capturedAt,
    );
    if (submission.taskId)
      await database.runAsync(
        'UPDATE assigned_tasks SET completed_at = ? WHERE id = ?',
        submission.capturedAt,
        submission.taskId,
      );
    await database.runAsync(
      'INSERT INTO sync_events (id, aggregate_id, event_type, payload_json, created_at) VALUES (?, ?, ?, ?, ?)',
      crypto.randomUUID(),
      submission.id,
      'submission.completed',
      JSON.stringify(submission),
      submission.capturedAt,
    );
  });
}

export async function pendingSubmissionCount() {
  const database = await getDatabase();
  const row = await database.getFirstAsync<{ count: number }>(
    "SELECT COUNT(*) AS count FROM field_submissions WHERE sync_state IN ('pending', 'needs_attention')",
  );
  return row?.count ?? 0;
}

export async function listPendingSubmissions(): Promise<LocalSubmission[]> {
  const database = await getDatabase();
  const rows = await database.getAllAsync<{ submission_json: string }>(
    "SELECT submission_json FROM field_submissions WHERE sync_state IN ('pending', 'needs_attention') ORDER BY created_at",
  );
  return rows.map((row) => JSON.parse(row.submission_json) as LocalSubmission);
}

export async function acknowledgeSubmissions(ids: string[]) {
  if (!ids.length) return;
  const database = await getDatabase();
  await database.withTransactionAsync(async () => {
    for (const id of ids)
      await database.runAsync(
        "UPDATE field_submissions SET sync_state = 'acknowledged' WHERE id = ?",
        id,
      );
  });
}

export async function storeReviews(reviews: Review[]) {
  const database = await getDatabase();
  for (const review of reviews)
    await database.runAsync(
      'INSERT OR IGNORE INTO operator_updates (id, update_json, received_at) VALUES (?, ?, ?)',
      review.id,
      JSON.stringify(review),
      new Date().toISOString(),
    );
}
export async function listReviews(): Promise<Review[]> {
  const database = await getDatabase();
  const rows = await database.getAllAsync<{ update_json: string }>(
    'SELECT update_json FROM operator_updates ORDER BY received_at DESC',
  );
  return rows.map((row) => JSON.parse(row.update_json) as Review);
}
export async function recordSyncRun(
  connectionType: string,
  acknowledgedBytes: number,
  durationMs: number,
) {
  if (acknowledgedBytes < 1 || durationMs < 1) return;
  const database = await getDatabase();
  await database.runAsync(
    'INSERT INTO sync_runs (id, connection_type, acknowledged_bytes, duration_ms, completed_at) VALUES (?, ?, ?, ?, ?)',
    crypto.randomUUID(),
    connectionType,
    acknowledgedBytes,
    durationMs,
    new Date().toISOString(),
  );
}
export async function estimateSyncSeconds(connectionType: string, pendingBytes: number) {
  const database = await getDatabase();
  const rows = await database.getAllAsync<{ acknowledged_bytes: number; duration_ms: number }>(
    'SELECT acknowledged_bytes, duration_ms FROM sync_runs WHERE connection_type = ? ORDER BY completed_at DESC LIMIT 5',
    connectionType,
  );
  if (rows.length < 3 || pendingBytes < 1) return null;
  const rates = rows
    .map((x) => x.acknowledged_bytes / (x.duration_ms / 1000))
    .sort((a, b) => a - b);
  const low = Math.max(1, Math.ceil(pendingBytes / rates[rates.length - 1]!));
  const high = Math.max(low, Math.ceil(pendingBytes / rates[0]!));
  return { low, high, samples: rows.length };
}
export async function recordUploadedMedia(
  submissionId: string,
  mediaId: string,
  serverUri: string,
) {
  const database = await getDatabase();
  const row = await database.getFirstAsync<{ submission_json: string }>(
    'SELECT submission_json FROM field_submissions WHERE id=?',
    submissionId,
  );
  if (!row) return;
  const submission = JSON.parse(row.submission_json) as LocalSubmission;
  submission.media = submission.media.map((item) =>
    item.id === mediaId ? { ...item, uri: serverUri } : item,
  );
  await database.runAsync(
    'UPDATE field_submissions SET submission_json=? WHERE id=?',
    JSON.stringify(submission),
    submissionId,
  );
}
