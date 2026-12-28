# BME detached generated preview, review only

Base be1ed31455b9354bdc6e36956ad1c3f0a0f8c741. Not mounted in any route,
no production board manifest, shared facts update, migration, hosted DB,
provider/inference or Apply activation. The component harness is an isolated
actual rendering of generated data, not proof of a signed-in browser journey.

## Reproduce

Install repository Python and root/web Node dependencies. Choose a fresh
directory **outside** this checkout (never copy boards into data/boards).

    OUT=$(mktemp -d)
    python scripts/build_bme_hidden_preview.py --out-dir "$OUT"
    BME_PREVIEW_DIR="$OUT" node --experimental-vm-modules node_modules/jest/bin/jest.js --runInBand --runTestsByPath tests/api/bme_generated_preview.test.ts tests/api/bme_track_choice_preview.test.ts
    (cd web && BME_PREVIEW_DIR="$OUT" node node_modules/jest/bin/jest.js --runInBand --runTestsByPath features/planner/components/BmeGeneratedPreview.test.tsx)

The test suites are opt-in: missing BME_PREVIEW_DIR skips only these new
artifact-specific tests. Existing BME route refusal tests run unmodified.
No live model or actual account. The actual review panel is deliberately
unmounted; it is rendered by the component test only.

## Findings at the pinned base

Without the isolated facts step, the existing generic builder correctly
keeps all IDs but has no BME program-scoped facts in the shared TAU 2026
snapshot. It produces 25 early + 11 late mandatory rows, 47 electives,
**all 83 hours unknown**. Early validation reports valid 0/0. A real
browser route is absent because the production board directory and manifest
have no BME boards. Do not mount those artifacts.

The detached source facts adapter only reads the BME spec and exact pinned
TCID 7623 evidence, using non-cancelled visible course_listing rows and
exact official timetable course_fact records. Duplicate identical listing
values collapse once; conflicts/missing hours stop the build. Offers are
not inferred from program membership or IMS groups; nine missing program
timetable records remain unknown rather than 'not offered'. One missing
weighted credit (0555-4450) is preserved null. No course-level prerequisite,
assessment weights, generalized syllabus or grade signal is invented.
Group-specific published syllabi stay in source evidence; they must be
rendered as group-specific, not flattened into a course-level assertion.

Result: 83 unique identities; 106 early + 38 late = 144 mandatory
semester hours, 100.5 + 37 = 137.5 weighted credits; 190 whole-degree
semester hours, 47 electives (one countable repository), 74 official
timetable course IDs. Early rows display verified term list but their
generic builder omits offered_in_year; that is a separate typed integration
gap. Early repo remains empty by design: 0555-2910 creative lab discovery
is not admission. Late repository retains exact lab 4 shas / 3.5 weighted
credits, A/B timetable; eligibility and group prerequisites remain
review-only. 6 shas humanities pending per-person rule/recognition.

The actual raw early-window validator says valid 106/106 and the generic
requirements panel would mislabel that as a whole-degree quota.
BmeDetachedReviewPanel shows window hours explicitly and the source whole
degree amount separately, always tells the reviewer this is not
registration or degree completion, omits the misleading early requirements
block, and does not include Apply. Late actual repository/requirements/
wire adapters and main selected-track rule use the generated board.
The mock choice transport is only a fixture for the real choice component
and hook; no owner persisted. Main rule shows needs_review before saved
pair, pass for the hypothetical source-listed 4+4+2 40-hour witness, and
needs_review on biomechanics (17 vs 17.5 contradiction). This is an
allocation witness, not full schedule or registrar eligibility. Existing
Apply refusal remains tested. ME/EE/CS actual boards still parse and no
active output files changed.

Remaining: put approved versioned facts into the real degree-scoped
publication pipeline (never overwrite other programs), authoritative
prerequisite/group/assessment representation, rotation/annual and
humanities review, explicit scope/metric handling for actual requirements
UI, atomic cross-window admission/choice/proposal transaction (#316),
and authenticated real browser route with isolated preview data. No source
waiver or launch implied.
