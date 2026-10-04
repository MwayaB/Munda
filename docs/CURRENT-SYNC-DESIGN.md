# Munda current bidirectional synchronization design

Status: implemented server protocol; operator migration is deliberately deferred
Updated: 8 September 2026

## Boundary

The server is the durable authority for shared farm state. An operator device is an offline-capable
replica with a local outbox. A synchronization request uploads device commands and downloads an
ordered farm change page in one exchange over any available internet connection.

This is not event sourcing. Current state remains directly readable and writable. The append-only
command ledger and change feed provide idempotency, synchronization, and provenance; current state
is never reconstructed by replaying them.

```mermaid
sequenceDiagram
  participant D as Operator device
  participant S as Sync API
  participant DB as PostgreSQL
  D->>S: protocolVersion, deviceId, cursor, commands
  S->>DB: BEGIN
  S->>DB: Reject duplicates or validate/apply new commands
  S->>DB: Compare-and-swap current work state
  S->>DB: Append change rows and command results
  S->>DB: COMMIT
  S->>DB: Read farm changes after cursor
  S-->>D: acknowledgements, rejections, changes, nextCursor, hasMore
```

## Request and response

`SyncRequestSchema` accepts `protocolVersion: 1`, `deviceId` when commands are present, a cursor,
a bounded page limit, and commands containing a client-generated UUID `commandId`, command type,
occurrence time, and payload. Supported commands are submission, task acknowledgement, notice heard,
insight heard, and evidence-request acknowledgement.

The response contains processed/acknowledged command IDs, per-command rejected operations, ordered
changes, `nextCursor`, and `hasMore`. Transitional submission and entity-ID acknowledgement arrays
and legacy response fields remain available so the untouched operator app continues to work.

The client advances its cursor only after applying the returned page transactionally. Retrying the
same accepted or rejected command ID returns its recorded result and does not apply it again.

## Persistence

- `device_events` is the processed-command ledger.
- `farm_changes` is the ordered append-only change feed.
- `farm_work_states` remains current state and uses atomic compare-and-swap.
- Work-state changes, change rows, and command results share one PostgreSQL transaction.
- Tasks, notices, shared Insight updates, evidence requests, markers, shared reviews, and the bounded
  farm projection enter the device feed.
- Planner-only AI drafts, private reviews, and unshared Insights do not enter the device feed.

This remains provenance with an audit trail, not event sourcing.

## Authentication

When `MUNDA_DEVICE_TOKENS` is configured as comma-separated `deviceId:token` pairs, sync requires the
matching bearer token. Development remains open when the variable is absent. This is a minimum pilot
control, not a multi-user authorization system.

## Operator compatibility boundary

`apps/operator-mobile` has not been changed. A later migration must apply change pages in SQLite,
persist the cursor only after successful application, and move its outbox to client-generated
command IDs.
