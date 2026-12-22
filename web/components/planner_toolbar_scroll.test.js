/**
 * Toolbar separation + AI chat scrolling (Matan, 2026-12-22).
 *
 * The catalog and the AI assistant each have exactly one entry point: their
 * own toolbar button ("מאגר הקורסים" / "עוזר AI"), grouped at the far end of
 * the toolbar away from the view switch. The rail header only titles the
 * open panel — the old "כלי תכנון" toggle plus in-rail tab strip duplicated
 * the AI entry.
 *
 * Desktop chat scrolling was dead: the rail body and the transcript were
 * both overflow-y:auto with no bounded height between them, so the
 * transcript grew to its content and its overscroll-contain trapped the
 * wheel. The fix bounds the whole height chain (rail height on desktop,
 * panel overflow hidden, min-height:0 flex at every step) so the transcript
 * is the single scroll region and the composer stays pinned under it.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const css = read('web/app/globals.css');
const workspace = read('web/features/planner/components/UnifiedPlannerWorkspace.tsx');
const conversation = read('web/features/agent/components/AcademicAgentConversation.tsx');
const journey = read('web/features/planner/components/NativePlannerJourney.tsx');
const proposalView = read('web/features/planner/components/ProposalView.tsx');

test('no "כלי תכנון" toggle and no duplicate in-rail tab strip', () => {
  expect(workspace).not.toContain('כלי תכנון');
  expect(workspace).not.toContain('workspace-tab-');
  expect(workspace).toContain("t('מאגר הקורסים', 'Course catalog')");
  expect(workspace).toContain('planner-toolbar-actions');
  expect(workspace).toContain('data-rail-button="courses"');
  expect(workspace).toContain('data-rail-button="agent"');
});

test('toolbar actions are grouped at the far end, hidden on phones (bottom bar owns them)', () => {
  expect(css).toMatch(/\.planner-toolbar-actions\s*\{[^}]*margin-inline-start:\s*auto/);
  expect(css).toContain('.planner-toolbar .planner-main-tabs, .planner-toolbar .planner-toolbar-actions { display: none; }');
});

test('chat panel never scrolls itself; the transcript is the one scroll region', () => {
  expect(css).toMatch(/#workspace-panel-agent\s*\{[^}]*overflow:\s*hidden/);
  expect(css).toMatch(/#workspace-panel-agent \.planner-agent-region\s*\{[^}]*min-height:\s*0/);
  // Bounded desktop rail height gives the flex chain something to fill.
  expect(css).toContain('height: calc(100dvh - 11rem);');
  // No minimum card height forcing the chat taller than its panel.
  expect(conversation).not.toContain('lg:min-h-[32rem]');
  expect(conversation).toContain('flex h-full min-h-0 flex-1 flex-col');
  expect(conversation).toContain('overflow-y-auto overscroll-contain');
});

test('open proposal never covers the chat or its send button', () => {
  // The proposal is a flex sibling under the chat inside the height-bounded
  // panel. Unbounded, it pushed the composer out of the overflow-hidden panel
  // and the transcript could not be scrolled (benchmark, 2026-12-22). It now
  // has a capped height and scrolls inside itself; the chat shrinks (flex-1,
  // min-h-0) and the composer never shrinks.
  expect(proposalView).toContain('max-h-[45dvh]');
  expect(proposalView).toContain('overflow-y-auto overscroll-contain');
  expect(proposalView).toContain('sticky bottom-0');
  expect(conversation).toContain('shrink-0 space-y-2 border-t');
  expect(journey).toContain('flex-col gap-4 overflow-hidden');
  expect(journey).not.toContain("block: 'start'");
});

test('brand assets and animated background untouched', () => {
  expect(css).toContain('.syllo-bg::before');
  expect(workspace).not.toContain('logo-');
});
