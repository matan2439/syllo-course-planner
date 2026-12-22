/**
 * Annual-course band on phones: the band spans both semester columns of its
 * year, and since PR #187 each phone column is 82vw, an uncapped band card
 * was 164vw wide — never fully on screen in either semester view, with its
 * actions a swipe away from its name. These source-level assertions pin the
 * mobile cap (one column wide, stuck to the board's inline-start edge) and
 * that wider screens keep the full two-column span.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const css = read('web/app/globals.css');

const mobileBlock = () => {
  const start = css.indexOf('@media (max-width: 640px)');
  expect(start).toBeGreaterThan(-1);
  // The block ends at the next top-level rule after it.
  const end = css.indexOf('\n:root { --planner-bottom-bar-offset', start);
  expect(end).toBeGreaterThan(start);
  return css.slice(start, end);
};

test('annual band is capped at one phone semester column and sticks to the board edge', () => {
  const band = mobileBlock().match(/\.planner-annual-band\s*\{([^}]*)\}/s)[1];
  // One column wide — fully visible inside the phone viewport, not 164vw.
  expect(band).toContain('width: 82vw');
  expect(band).toContain('max-width: 82vw');
  expect(band).not.toContain('164vw');
  // Stays in view (and tappable) whichever semester is snapped in.
  expect(band).toContain('position: sticky');
  expect(band).toContain('inset-inline-start: 0');
  expect(band).toContain('justify-self: start');
});

test('phone semester columns stay 82vw snap columns (the cap matches one column)', () => {
  const mobile = mobileBlock();
  expect(mobile).toContain('.planner-year-pair-2 { grid-template-columns: repeat(2, 82vw); min-width: 164vw; }');
  expect(mobile).toContain('.planner-semester-cell { scroll-snap-align: start; }');
});

test('desktop annual band keeps spanning both columns (no cap outside the phone query)', () => {
  const desktop = css.slice(0, css.indexOf('@media (max-width: 640px)'));
  expect(desktop).not.toContain('.planner-annual-band');
  expect(desktop).toContain('.planner-year-pair-2 { grid-template-columns: repeat(2, minmax(17rem, 1fr)); min-width: 34rem; }');
  const band = read('web/features/planner/components/AnnualCourseBand.tsx');
  expect(band).toContain("gridColumn: '1 / span 2'");
  expect(band).toContain('planner-annual-band');
});
