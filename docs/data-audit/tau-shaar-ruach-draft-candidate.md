# TAU engineering 2026/27: detached Shaar Ruach candidate contract

Depends on the audited current sources in [the reconciliation](tau-shaar-ruach-2026-reconciliation.md) (#290). Review-only. Do **not** copy into `data/general_courses_shaar_ruach.json`, mount the detached catalog, edit registry status, or rewrite existing saved boards.

## What downstream BME / Materials work can reuse

`tests/test_tau_shaar_ruach_candidate.py::build_candidate` takes the source reconciliation and exact destination identity (`tau`, 2026, `draft`, BME/7623 or Materials/7843). It emits:

* 86 current handbook/timetable membership rows (all original facts and group terms preserved; not personal eligibility);
* 12 quarantined rows and their exact conditions/discrepancies, including both 4-hour/4-credit rows;
* 74 ordinary 2-hour/2-credit rows for a **detached, temporary adapter rehearsal only**. They retain the official 2026/27 A/B terms, not a promise of future offerings. No invented syllabus, group time, recognized credit for a specific student, or personal eligibility;
* a requirement **hold** with 6 hours, `course_ids: []`, `needs_review: true`, no catalog_file, no automatic candidate addition or credit. Keep the known-gaps and publish gates.

Other Humanities courses can be considered only with the program secretariat and satisfied prerequisites. Do not assume three courses is an exception-free universal rule. Engineering language courses are excluded. Music-tech exemptions require explicit variant review.

The current generic board adapter hardcodes weekly_hours=2 and reads a coarse allowed ID set; it cannot express all twelve review conditions or automatically infer recognition for the two 4-hour rows. The ordinary rehearsal projection excludes them *physically*, so even an intentionally overbroad detached allow-list cannot load them. That is not enough for arbitrary manually placed courses: current generic validation counts overall planned hours from placements, and category IDs can count completed/placed records independent of the repository. The actual requirement hold is empty; a future enabled catalog must keep both catalog and requirement allow-list reconciled and add appropriate validation before trusting arbitrary placements. Existing live placements are never migrated or touched here.

## Verification

Four tests cover exact BME and Materials scope; exclusion of reviewed rows and wrong institution/year/program/status; detached generic board adapter with no additions from the held pool; zero category counts/credits from reviewed completed IDs against the held and ordinary-only pools; synthetic DegreeSpec -> spec_to_program -> generic onboarding preserving the unpublished gates. Local execution used the actual pinned board/requirements function bodies in isolation with memory-only paths (full module imports lacked SQLAlchemy); real local DegreeSpec/onboarding imported successfully. CI will exercise the regular app module imports in its configured environment.

No app, DB, deployment, shared facts, existing program, or paid-model operation.
