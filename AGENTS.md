# Contributor instructions

Read `docs/CURRENT-SCOPE.md` and, for synchronization work, `docs/CURRENT-SYNC-DESIGN.md`.

- Search `packages/contracts` before creating a new model. Extend existing representations instead of duplicating them.
- AI suggestions remain drafts until explicit human approval. Validate AI responses and retain non-empty provenance.
- Send AI a bounded, relevant context package, never an entire farm/work aggregate.
- Operator evidence requires voice and camera photos; do not introduce structured observation fields or gallery selection.
- Shared reviews require human voice feedback; private reviews do not.
- Planner transcripts are secondary records, never a gate on task delivery. Editing text does not change the recording.
- Farm corrections use atomic expected-version checks. Sync commands are idempotent by command ID.
- Instrument suggestions need fabrication guidance unless the farm has established that instrument type; reuse the existing Source model.
- Use only the existing weather provider. Do not add calibration, scoring, marketplaces or multi-operator permissions.
- Operator-mobile is outside routine planner/server changes unless explicitly requested.
- Back within a wizard returns one step and preserves data; elsewhere it returns to the caller. Verify native browser back as well as in-app controls.
- Preserve unrelated changes. Add regression tests and cite actual enforcement paths when reporting completion. Distinguish tests run from unverified behavior.
