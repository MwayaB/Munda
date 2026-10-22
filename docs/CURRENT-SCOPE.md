# Munda MVP — Reconciled Scope

Status: authoritative; supersedes earlier scope notes where they conflict
Effective: 27 August 2026

## Keep

- Markers retain fabrication recipe, durability, and lifecycle status.
- Approval creates an immutable assignment snapshot.
- Explicit farm-context corrections retain reason codes.
- Submission synchronization is idempotent by submission ID.
- Each submission records the actual performer as free text.

## Cut

- Local units, including `ndime`, and all structured quantity-field support.
- Person, Responsibility, FarmRole, PersonFarmRole, and WorkGroup entities.
- Goal as a separate entity; Plan owns `goalStatement` and `season`.
- Protocol/template marketplace or public browsing.

## Observation model

Every task template requires:

- At least one evidence photo.
- A voice observation.
- Optional marker provenance as decided by the planner.

The operator path contains no numeric, counter, choice, local-unit, or free-text observation questions. The actual performer remains a free-text attribution field rather than a roster reference.

The operator can also create an unplanned-reality submission without an assignment. It requires a known farm place, voice, at least one camera photo, operator label, actual-performer text, and the same offline/manual-sync behavior as assigned observations.

## Approval rules

- AI-suggested plans are persisted as `draft` with no approval timestamp.
- A separate planner action changes a draft plan to `approved`.
- Assignments may reference only approved plans.
- A review requires human-recorded voice feedback only when it is shared with the operator.
  Routine private acceptance may be saved without a feedback recording.

## Assignment provenance

The immutable assignment snapshot retains:

- `templateId`
- optional `planId`
- optional `markerId`
- place identity and assignment-time label
- assignment-time marker label
- decision purpose
- intended performer text
- human instruction recording ID and URI
- voice/photo evidence requirements
- assignment timestamp and snapshot version

## Current concurrency constraint

Farm profiles, plans/tasks, sources, markers, and weather snapshots use relational reads.
Sources, markers, and weather snapshots retain aggregate mirrors written in the same transaction.
Reference collections preserve insertion order, and work reads use one repeatable-read snapshot. Work mutations still retain a
compatibility JSONB aggregate with an atomic version check, alongside relational projections.
Unrelated work edits can therefore contend on the same aggregate. Completing this transition and
verifying PostgreSQL end-to-end behavior remain outstanding; do not assume full normalization.

## AI review mechanisms

- A completed individual review may produce an AI-suggested follow-on task. It remains a suggestion
  until the planner saves, prepares, and explicitly approves it.
- An Insight is AI-generated only after every task in a plan is complete and uses the plan's
  accumulated human-confirmed reports. It remains `awaiting_validation` until the planner validates
  it.
- Completing one task does not itself create an Insight.
- Season-end generation is deferred until Munda has a real season boundary event.

## Observation weather provenance

- Human-confirmed farm observations remain authoritative; forecast associations do not alter them.
- On first review completion, bounded whole-word weather/water terms or a rain-gauge task may
  associate the observation with a saved forecast. This is deterministic matching, not semantic
  understanding; the supported terms include English and Chichewa `mvula`.
- Eligible snapshots belong to the farm, were retrieved no later than capture, include the
  capture date in the forecast location's timezone, and match recorded place coordinates or
  (when coordinates are absent) the farm locality. Unknown/malformed context leaves no link.
- The initial association, including no match, is preserved on repeated review. Existing reviewed
  associations are not silently recomputed under the revised rules.
- Aggregate and relational submission weather links commit atomically. Migration 008 copies
  established aggregate links without recalculating them and rejects inconsistent provenance.
- External forecasts remain excluded from every AI prompt. Linkage correctness tests do not
  establish meteorological forecast accuracy; no forecast calibration or scoring is introduced.
