# AI planner: verified prerequisites + evidence scoring

What the deterministic optimization engine (`build_plan` / `PlannerWorker` /
`validateCandidate`) enforces and scores, and what it deliberately does not.

## Verified prerequisites block new AI proposals

Official AND/OR prerequisites from `data/prerequisites/tau.json`
(`api/ai/prerequisites.ts`) are enforced by
`api/ai/prerequisite_enforcement.ts` on every model built for a new AI
proposal (`enforceVerifiedPrerequisites`, set by `buildModel(..., { aiProposal: true })`
in generate-plan, the agent session, and authoritative apply validation).
The search rejects mutations that would create a blocking violation, so the
planner orders/adds prerequisites or delays the dependent course; a draft
that still carries one is invalid, is never presented as valid, and cannot
be applied. The Hebrew error names the course and the missing prerequisite.

Classification, per unmet requirement group (alternatives joined by OR):

- **Blocking** — at least one alternative is in this program's course
  universe, so the planner could have prevented the violation.
- **Official-data exception** (disclosed in Hebrew, never blocking) — the
  violation is an inconsistency of the official data / official path:
  every alternative lies outside this program's universe, the official
  sources disagree / the record needs review, or the identical violation
  already sits on the baseline board the AI started from with the course
  pinned/locked there (committed board / official default skeleton), so the
  AI cannot move it. An unpinned pre-placed course is not an exception:
  the planner must fix it or the plan blocks.
- **Advisory** — the record is not `verified`, or the student's completion
  history is unknown. Never blocks.

### D1–D3 (PR #153 discrepancy register)

Strict enforcement would have blocked 2–4 placements on the official
mechanical-engineering default path. D1: 0542-3804 officially requires
0509-1820, which the official ME path never takes (it takes 0542-1821);
0509-1820 is outside the ME course universe, so this classifies as an
official-data exception — disclosed, not blocking, and the official
skeleton stays buildable. D2/D3 are covered by the same two generic rules
(alternatives outside the program universe; violation already present in
the baseline/official skeleton) rather than by per-course hardcoding, so a
future registrar inconsistency of the same shape is handled the same way,
while any violation the planner can actually prevent still blocks.

Manual board editing does not set the enforcement flag: existing student
plans keep their current validation and are never retroactively
invalidated by this layer.

## Evidence scoring (syllabus / grades / external)

`api/ai/course_evidence_scoring.ts`, all local committed data, no network
at plan time:

- **Syllabus interest match** — stated focus areas matched against the
  syllabus text the board already carries (topics/summary/assessment/
  structure, from the official TAU syllabus pages). Bounded weight
  (0.5 per matched area) inside the existing lexicographic `interest_fit`
  slot: below completion, requirements, legality and explicit preferences,
  so it only ranks otherwise-legal alternatives. The matched syllabus text
  is returned as explanation evidence (`evidence_fit` in `build_plan`).
- **Historical grades/difficulty** — committed snapshots
  `data/grades/snapshots/{tauplus,arazim}.json` (TAU+/ארזים, refreshed
  offline) fill `grade_average` where the board has none, feeding the
  existing difficulty/comfort tiebreaker.
- **External evidence** — only already-collected, cited goal→capability
  relationships (`external_context_evidence.ts`) boost the syllabus fit of
  the attested capability (capped), with publisher/URL/quote carried into
  the explanation. No general web search and no new external provider.

Not scored: live syllabus/grade fetches, raw external text, course titles
as interest evidence.
