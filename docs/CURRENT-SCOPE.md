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

Farm profiles and selected work entities use normalized tables. Work mutations still retain a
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
