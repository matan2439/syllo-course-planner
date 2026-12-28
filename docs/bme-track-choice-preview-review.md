# Hidden BME explicit track choice, version-scoped review

Stacked on exact green #309 commit b3c1a395. That slice's
[CI run 52370799271](https://github.com/matan2439/syllo-course-planner/actions/runs/52370799271)
passed 142 API tests, API typecheck and 119 Python tests. It remains unchanged.

## Existing versioned storage, not inferred preference

The existing `student_workspace_documents` table accepts opaque scope keys
with an owner hash and monotonic revision/CAS. A new **preview-only** canonical
degree document scope `degree_tracks:biomedical_engineering_2027` uses this
existing storage, no schema migration. Its exact catalog/rule version key is
`tau:7623:2026:4-4-2:v1`. A typed document accepts exactly two distinct
known track IDs, or explicit clear; duplicates, unknown IDs and one or three
tracks are rejected. No owner or revision is accepted as authoritative from
planner request preferences. Server authenticated owner scope and canonical
preview degree gating apply; other degrees, window IDs on write, and production
cannot enter this choice route. Both BME windows may reload the single canonical
document, never a second counted course.

The hidden main board has an accessible explicit two-checkbox confirmation
picker. Pending selection is not the saved choice; a conflict does not silently
overwrite a newer revision, and refresh is explicit. Edits invalidate the
local proposal version; rule presentation displays only the confirmed snapshot.
No preview Apply is offered: it remains blocked with a clear explanation.

## Authoritative planner route

`generate-plan` and the conversation handler reload the owner-bound track
document before model construction. The same trusted snapshot goes through
`buildModel` to the existing shared selected-track rule evaluator; the agent's
preferences and client plan_context cannot fabricate a confirmed track choice.
The existing authoritative candidate validator reloads the same document and
rejects any unresolved selected-track rule. Constraint fingerprints for this
track-aware board include catalog key, exact normalized tracks and workspace
revision; a clear, unavailable snapshot, changed/reconfirmed selection or
stale revision cannot reuse the prior proposal fingerprint. Existing active
board fingerprints are unchanged.

The source conflict remains: biomechanics requires 17.5 semester-hours but
four required-track courses yield at most 17. Selecting it stores the
student's preference but cannot validate a plan. No registrar acceptance,
student prerequisites or graduation is certified.

## Production boundary

The versioned workspace can be persisted for isolated editable previews using
existing owner-authenticated infrastructure. **No actual production user data
is accessed or written by tests.** The account workspace and planner board
transactions may be distinct; a last-second track revision write could race
an Apply after revalidation. Until canonical degree-wide atomic admission and
choice-version validation are in the same authoritative commit transaction,
the hidden BME Apply endpoint always refuses application (including replay).
Existing active program behavior is untouched. Manual/restore/cross-window
admission and source rule release blockers remain separate gates. No BME status
or deployment changed.

The scoped, branch-only CI verifies isolated MemoryStudentWorkspaceStore,
actual model/reload and fingerprint, preview Apply refusal, existing route
regressions, explicit UI confirmation/CAS failure, and API/Web typechecking.
Actual pass counts will be recorded only after CI completes.

Initial exact commit 452fef36 passed [CI run 52372976245](https://github.com/matan2439/syllo-course-planner/actions/runs/52372976245): 82 API, 40 Web tests and both typechecks. A final focused recovery regression additionally tests reload/confirm after a competing revision, clear and reconfirm after an incomplete choice, stale Apply refusal, and no cross-degree/window model bleed. Its repeat CI must be verified separately.
