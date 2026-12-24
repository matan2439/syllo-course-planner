/**
 * Toolbar separation + AI chat scrolling (Matan, 2026-12-22).
 *
 * The catalog and the AI assistant each have exactly one entry point: their
 * own toolbar button ("מאגר הקורסים" / "עוזר AI"), grouped at the
 * inline-start end of the toolbar — the side the rail/drawer opens from —
 * with the view switch pushed to the opposite end (Matan, 2026-12-23).
 * The rail header only titles the open panel — the old "כלי תכנון" toggle
 * plus in-rail tab strip duplicated the AI entry.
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
const creditsChip = read('web/features/billing/CreditsChip.tsx');
const aiAccess = read('web/features/billing/ai_access.tsx');

test('no "כלי תכנון" toggle and no duplicate in-rail tab strip', () => {
  expect(workspace).not.toContain('כלי תכנון');
  expect(workspace).not.toContain('workspace-tab-');
  expect(workspace).toContain("t('מאגר הקורסים', 'Course catalog')");
  expect(workspace).toContain('planner-toolbar-actions');
  expect(workspace).toContain('data-rail-button="courses"');
  expect(workspace).toContain('data-rail-button="agent"');
});

test('toolbar actions sit on the drawer side, view tabs opposite, both hidden on phones', () => {
  // DOM order: actions (inline-start, the rail's inset-inline-start side)
  // before plan tools/years, view tabs last and pushed to inline-end.
  const actionsAt = workspace.indexOf('className="planner-toolbar-actions"');
  const tabsAt = workspace.indexOf('className="planner-main-tabs"');
  expect(actionsAt).toBeGreaterThan(-1);
  expect(tabsAt).toBeGreaterThan(actionsAt);
  expect(css).toMatch(/\.planner-main-tabs\s*\{[^}]*margin-inline-start:\s*auto/);
  expect(css).toMatch(/\.planner-toolbar-actions\s*\{[^}]*border-inline-end:/);
  expect(css).not.toMatch(/\.planner-toolbar-actions\s*\{[^}]*margin-inline-start:\s*auto/);
  expect(css).toContain('.planner-toolbar .planner-main-tabs, .planner-toolbar .planner-toolbar-actions { display: none; }');
});

test('phone catalog add with a chosen semester stays in the catalog with a confirmation', () => {
  // Explicit semester + phone: no rail close, no main-tab jump; an inline
  // notice with a "צפייה בלוח" escape hatch instead. Board prompts
  // (prerequisite warning / manual-edit error) pull the student to the board.
  expect(workspace).toContain('if (semesterId && phone)');
  expect(workspace).toContain('planner-catalog-add-notice');
  expect(workspace).toContain("t('צפייה בלוח', 'View board')");
  expect(workspace).toContain('onManualAddAttention={onManualAddAttention}');
  expect(journey).toContain('onManualAddAttention');
  expect(journey).toContain('manualAddAttentionKey');
});

test('proposal panel gets a larger share on phones, desktop cap unchanged', () => {
  expect(proposalView).toContain('planner-proposal-panel');
  expect(proposalView).toContain('max-h-[45dvh]');
  const phoneBlock = css.slice(css.indexOf('@media (max-width: 1023px)'));
  expect(phoneBlock).toMatch(/#plan-proposal\.planner-proposal-panel\s*\{\s*max-height:\s*58dvh/);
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

test('toolbar icons are inline SVG, not font glyphs that render as tofu boxes', () => {
  // Live check 2026-12-23: the grid/sparkle text glyphs next to
  // "מאגר הקורסים" / "עוזר AI" rendered as empty rectangles because those
  // codepoints are missing from the UI font stack. Icons must be SVG.
  const toolbar = workspace.slice(workspace.indexOf('planner-toolbar-actions'), workspace.indexOf('planner-main-tabs'));
  expect(toolbar).not.toMatch(/[▦✦]/);
  expect(toolbar.match(/<svg aria-hidden="true"/g)).toHaveLength(2);
});

test('assistant avatars and credits chip icons are inline SVG, not the sparkle glyph', () => {
  // Same tofu-box defect as the toolbar icons above: the sparkle text glyph
  // is missing from the UI font stack, so the assistant avatars (header,
  // empty state, message, pending), the paywall badge and the credits chip
  // rendered empty rectangles. Icons must be inline SVG (same sparkle shape
  // as AccountButton / the toolbar AI button).
  for (const source of [conversation, creditsChip, aiAccess]) {
    expect(source).not.toContain('✦');
  }
  expect(conversation.match(/<svg aria-hidden="true"/g)).toHaveLength(4);
  expect(creditsChip.match(/<svg aria-hidden="true"/g)).toHaveLength(1);
  expect(aiAccess.match(/<svg aria-hidden="true"/g)).toHaveLength(1);
});
