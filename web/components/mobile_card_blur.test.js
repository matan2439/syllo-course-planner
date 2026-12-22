/**
 * Phone board cards carry no backdrop blur: /planner renders 20+ Card
 * instances at once, and each backdrop-blur-sm is a compositing pass over
 * the animated background — the main mobile scroll/paint cost. Phones
 * (<640px, below Tailwind's sm) instead get a more opaque --surface so
 * the cards keep the same frosted read; sm and up are pixel-identical to
 * before. Single floating surfaces (modal, popover, search, rail,
 * toolbar, bottom bar) keep their blur — there is only one of each.
 */
const fs = require('fs');
const path = require('path');
const React = require('react');
const { render } = require('@testing-library/react');
const { Card } = require('./ui');

const ROOT = path.resolve(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const css = read('web/app/globals.css');

const surfaceAlpha = (block, selector) => {
  const rule = block.match(new RegExp(`${selector}\\s*\\{([^}]*)\\}`));
  expect(rule).not.toBeNull();
  const surface = rule[1].match(/--surface:\s*rgba\([^)]*,\s*([\d.]+)\)/);
  expect(surface).not.toBeNull();
  return Number(surface[1]);
};

const mediaBlock = (query) => {
  const start = css.indexOf(query);
  expect(start).toBeGreaterThan(-1);
  const end = css.indexOf('\n}\n', start);
  expect(end).toBeGreaterThan(start);
  return css.slice(start, end);
};

test('Card blurs only from sm up — no unprefixed backdrop-blur on phones', () => {
  const { container } = render(React.createElement(Card, null, 'x'));
  const classes = container.firstChild.className.split(/\s+/);
  expect(classes).toContain('sm:backdrop-blur-sm');
  expect(classes).not.toContain('backdrop-blur-sm');
  expect(classes).toContain('bg-[var(--surface)]');
});

test('desktop --surface tokens are unchanged (light .72, dark .62)', () => {
  const beforeMobile = css.slice(0, css.indexOf('@media (max-width: 639px)'));
  expect(surfaceAlpha(beforeMobile, ':root')).toBe(0.72);
  expect(surfaceAlpha(beforeMobile, ":root\\[data-theme='dark'\\]")).toBe(0.62);
  expect(surfaceAlpha(beforeMobile, ':root:not\\(\\[data-theme\\]\\)')).toBe(0.62);
});

test('phones get a more opaque but still translucent --surface (light .88, dark .82)', () => {
  const phone = mediaBlock('@media (max-width: 639px) {');
  const light = surfaceAlpha(phone, ':root');
  const dark = surfaceAlpha(phone, ":root\\[data-theme='dark'\\]");
  expect(light).toBe(0.88);
  expect(dark).toBe(0.82);
  // Compensates for the lost blur, but alpha < 1 keeps the animated
  // background visible through the cards.
  expect(light).toBeGreaterThan(0.72);
  expect(dark).toBeGreaterThan(0.62);
  expect(light).toBeLessThan(1);
  expect(dark).toBeLessThan(1);

  const phoneOsDark = mediaBlock('@media (max-width: 639px) and (prefers-color-scheme: dark)');
  expect(surfaceAlpha(phoneOsDark, ':root:not\\(\\[data-theme\\]\\)')).toBe(0.82);
});

test('the opaque phone surface exists only inside the phone queries', () => {
  for (const value of ['rgba(255, 255, 255, 0.88)', 'rgba(23, 26, 35, 0.82)']) {
    let index = css.indexOf(value);
    expect(index).toBeGreaterThan(-1);
    while (index !== -1) {
      const queryStart = Math.max(
        css.lastIndexOf('@media (max-width: 639px)', index),
        css.lastIndexOf('@media (max-width: 639px) and (prefers-color-scheme: dark)', index),
      );
      expect(queryStart).toBeGreaterThan(-1);
      expect(css.indexOf('\n}\n', queryStart)).toBeGreaterThan(index);
      index = css.indexOf(value, index + 1);
    }
  }
});

test('single floating surfaces keep their blur at every width', () => {
  const panel = read('web/features/courses/components/CourseDetailsPanel.tsx');
  expect(panel.match(/ backdrop-blur-sm/g)).toHaveLength(2); // overlay + panel
  expect(read('web/features/planner/components/ProgressBadge.tsx')).toContain(' backdrop-blur-sm');
  expect(read('web/features/courses/components/RepositoryExplorer.tsx')).toContain(' backdrop-blur-sm');
  // Rail, toolbar and phone bottom bar keep their CSS backdrop-filter.
  expect(css).toContain('backdrop-filter: blur(18px)');
  expect(css.match(/backdrop-filter: blur\(14px\)/g)).toHaveLength(2);
});

test('animated background and brand mark are untouched', () => {
  expect(css).toContain('.syllo-bg::before');
  expect(css).toContain('animation: syllo-drift var(--syllo-bg-duration)');
  expect(css).toContain('--syllo-bg-image:');
  expect(css).toContain('.syllo-brand-asset { display: block;');
  // High-contrast surfaces stay fully opaque and are declared after the
  // phone override, so they keep winning on phones too.
  const highContrast = css.indexOf(":root[data-contrast='high'] {");
  expect(highContrast).toBeGreaterThan(css.indexOf('@media (max-width: 639px)'));
  expect(css.slice(highContrast)).toContain('--surface: #FFFFFF');
});
