/**
 * Overlay stacking guards (Matan screenshot, 2026-12-22): the plan-actions
 * menu opened partially obscured under the board/setup banner, and bars
 * painted over each other. Root cause: .planner-toolbar has backdrop-filter
 * (a stacking context) but carried no position/z-index, so later board
 * content painted over everything inside it, menu z-index notwithstanding.
 * These source-level assertions pin the ladder in globals.css.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const css = read('web/app/globals.css');

test('one z-index ladder orders toolbar < rail < bottom bar < header < profile < modal', () => {
  const value = (name) => Number(css.match(new RegExp(`--z-${name}:\\s*(\\d+)`))[1]);
  expect(value('toolbar')).toBeLessThan(value('rail'));
  expect(value('rail')).toBeLessThan(value('bottom-bar'));
  expect(value('bottom-bar')).toBeLessThan(value('header'));
  expect(value('header')).toBeLessThan(value('profile'));
  expect(value('profile')).toBeLessThan(value('modal'));
  expect(value('modal')).toBeLessThan(value('tour'));
  expect(value('tour')).toBeLessThan(value('top-modal'));
});

test('planner toolbar carries its ladder value so its menu paints over the board', () => {
  const toolbar = css.match(/\.planner-toolbar\s*\{([^}]*)\}/s)[1];
  expect(toolbar).toContain('position: relative');
  expect(toolbar).toContain('z-index: var(--z-toolbar)');
  expect(css).toMatch(/\.planner-rail\s*\{[^}]*z-index: var\(--z-rail\)/s);
  expect(css).toContain('z-index: var(--z-bottom-bar)');
  expect(css).toContain('z-index: var(--z-profile)');
  const shell = read('web/features/shell/components/ProductShell.tsx');
  expect(shell).toContain('relative z-50'); // header = --z-header (50)
});

test('plan-actions menu is viewport-pinned on phones and stops above the bottom bar', () => {
  const panel = read('web/features/planner/components/SavedPlansPanel.tsx');
  expect(panel).toContain('plan-actions-menu');
  expect(panel).toContain('--plan-menu-top');
  expect(panel).toContain('var(--planner-bottom-bar-offset)');
  const mobile = css.slice(css.indexOf('@media (max-width: 1023px)'));
  const menu = mobile.match(/\.plan-actions-menu\s*\{([^}]*)\}/s)[1];
  expect(menu).toContain('position: fixed');
  expect(menu).toContain('inset-inline: 1rem');
  expect(menu).toContain('var(--planner-bottom-bar-offset)');
  // Header popovers get the same bottom-bar clearance on phones.
  const header = mobile.match(/\.header-popover\s*\{([^}]*)\}/s)[1];
  expect(header).toContain('var(--planner-bottom-bar-offset)');
});

test('header popovers size from their measured top, not a fixed 8rem guess', () => {
  for (const f of ['web/features/auth/AccountButton.tsx', 'web/features/planner/components/ProgressBadge.tsx']) {
    const src = read(f);
    expect(src).toContain('--header-popover-top');
    expect(src).toContain('max-h-[calc(100dvh-var(--header-popover-top,8rem)-0.5rem)]');
    expect(src).not.toContain('max-h-[calc(100dvh-8rem)]');
  }
});
