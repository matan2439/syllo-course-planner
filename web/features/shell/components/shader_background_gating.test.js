/**
 * Route gating for the real WebGL ShaderGradient background.
 *
 * The shader renders on the visible app-shell/content routes; a route can opt into the
 * lightweight CSS-only background via ProductShell's preferLightweightBackground, and the
 * canonical unified planner explicitly keeps the visible product background.
 *
 * These are source-level wiring assertions (no board fixture needed), matching
 * the style of web_next_wiring / shader_background_viewport_safety.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

test('ProductShell derives a lightweight-background flag from the route preference and passes it down', () => {
  const shell = read('web/features/shell/components/ProductShell.tsx');
  expect(shell).toMatch(/preferLightweightBackground\s*\?\?\s*false/);
  expect(shell).toMatch(/<ShaderGradientBackground\s+lightweight=\{/);
});

test('ShaderGradientBackground gates the WebGL scene on the lightweight prop', () => {
  const bg = read('web/features/shell/components/ShaderGradientBackground.tsx');
  expect(bg).toContain('lightweight');
  expect(bg).toContain('ShaderScene');
  // WebGL is skipped when lightweight (and only mounts client-side).
  expect(bg).toMatch(/!lightweight/);
  expect(bg).toContain("ssr: false");
  // The CSS fallback / clip box is always present.
  expect(bg).toContain('className="syllo-bg"');
});

test('phones keep the animated background at reduced pixel density', () => {
  const bg = read('web/features/shell/components/ShaderGradientBackground.tsx');
  // Compact/coarse devices select the low-density tier, they are NOT banned:
  // the moving background is brand identity (Matan, 2026-12-21/22).
  expect(bg).toContain("(max-width: 1023px), (pointer: coarse)");
  expect(bg).toContain('pixelDensity={compactDevice ? 0.6 : 1}');
  // Only explicit data-saver / very low memory / reduced motion stay CSS-only.
  expect(bg).toContain('saveData');
  expect(bg).toContain('deviceMemory <= 2');
  expect(bg).toMatch(/!constrainedDevice/);
  expect(bg).toMatch(/!reducedMotion/);
  const constrained = bg.slice(bg.indexOf('setConstrainedDevice('), bg.indexOf('setConstrainedDevice(') + 300);
  expect(constrained).not.toContain('max-width');
  expect(constrained).not.toContain('pointer: coarse');
  // Mount is deferred to idle and pauses when the tab is hidden.
  expect(bg).toContain('requestIdleCallback');
  expect(bg).toContain('visibilitychange');
  expect(bg).toContain('className="syllo-bg"');
});

test('/planner explicitly keeps the product background for the unified workspace', () => {
  const page = read('web/app/planner/page.tsx');
  expect(page).toContain('preferLightweightBackground={false}');
  expect(page).toContain('UnifiedPlannerWorkspace');
});

test('the shader scene never intercepts input and uses the documented waterPlane config', () => {
  const scene = read('web/features/shell/components/ShaderScene.tsx');
  expect(scene).toContain("pointerEvents=\"none\"");
  expect(scene).toContain("type=\"waterPlane\"");
});
