import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { cleanup, createUser, go, newStamp, pool, signIn } from './helpers.mjs';

// T041 (NFR-1, NFR-2, NFR-3, NFR-5, NFR-29, QG-2, QG-3): the main pages for a student and a teacher at 375, 768 and 1440 px in the
// light and dark themes. For every page and combination: the document does not scroll sideways, the main navigation offers the same
// items on every page, there are no console errors, and axe finds no WCAG 2.1 A/AA violation. On the viewer, the text on its
// translucent panels keeps the contrast ratio against the worst background the 3D scene can put behind it.
// Screenshots go to VISUAL_PASS_DIR (default: a temporary folder) for a human look.
const backend = createRequire(fileURLToPath(new URL('../../backend/', import.meta.url)));
const { makeGlb } = backend('./tests/helpers/makeGlb.js');
const publicDir = join(tmpdir(), 'anatolearn-e2e-public');
const shots = process.env.VISUAL_PASS_DIR || mkdtempSync(join(tmpdir(), 'visual-pass-'));
mkdirSync(shots, { recursive: true });
const stamp = newStamp('vp');
const VIEWPORTS = [{ name: '375', width: 375, height: 812 }, { name: '768', width: 768, height: 1024 }, { name: '1440', width: 1440, height: 900 }];
const THEMES = ['light', 'dark'];
const users = {}; let modelId;

test.beforeAll(async () => {
  users.student = await createUser(stamp, 'student', 'Student');
  users.teacher = await createUser(stamp, 'teacher', 'Teacher');
  mkdirSync(join(publicDir, 'models', 'anatomy'), { recursive: true }); mkdirSync(join(publicDir, 'videos'), { recursive: true });
  const glb = await makeGlb(30), file = `/models/anatomy/${stamp}.glb`, video = `/videos/${stamp}.webm`;
  writeFileSync(join(publicDir, file), glb);
  copyFileSync(fileURLToPath(new URL('../fixtures/clip.webm', import.meta.url)), join(publicDir, video));
  modelId = (await pool.query('INSERT INTO models(title,file_path,is_published,program_id,file_size,owner_id) VALUES($1,$2,true,1,$3,$4) RETURNING id', [`Visual ${stamp}`, file, glb.length, users.teacher.id])).rows[0].id;
  const label = async (name, x) => (await pool.query("INSERT INTO annotations(model_id,annotation_type,label,description,annotation_data) VALUES($1,'point',$2,$3,$4) RETURNING id",
    [modelId, `${name} ${stamp}`, `${name} description ${stamp}`, JSON.stringify({ position: { x, y: 0, z: Math.sqrt(1 - x * x) }, view: { x: 0, y: 0, z: 1 } })])).rows[0].id;
  const first = await label('Biceps', -0.4); await label('Triceps', 0.4);
  await pool.query('INSERT INTO videos(title,video_path,is_published,program_id,annotation_id,owner_id) VALUES($1,$2,true,1,$3,$4)', [`Clip ${stamp}`, video, first, users.teacher.id]);
  await pool.query("INSERT INTO resources(title,resource_type,file_path,is_published,program_id,owner_id) VALUES($1,'link','https://example.org/anatomy',true,1,$2)", [`Link ${stamp}`, users.teacher.id]);
});
test.afterAll(async () => {
  await pool.query('DELETE FROM videos WHERE title LIKE $1', [`%${stamp}`]);
  await pool.query('DELETE FROM resources WHERE title LIKE $1', [`%${stamp}`]);
  await cleanup(stamp);
  rmSync(join(publicDir, 'models', 'anatomy', `${stamp}.glb`), { force: true }); rmSync(join(publicDir, 'videos', `${stamp}.webm`), { force: true });
});

const PAGES = [['dashboard', '/dashboard'], ['models', '/3dviewer'], ['videos', '/videos'], ['quizzes', '/quizzes'], ['library', '/library'], ['search', '/search'], ['profile', '/profile']];
const watch = (page, errors) => {
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error' && !message.location().url.endsWith('/favicon.ico')) errors.push(`${message.text()} @ ${message.location().url}`); });
};
async function navigationItems(page) {
  const toggle = page.getByRole('button', { name: 'Toggle navigation' });
  const compact = await toggle.isVisible();
  if (compact) await toggle.click();
  const names = await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link').filter({ visible: true }).evaluateAll((links) => links.map((link) => link.getAttribute('aria-label') || link.textContent.trim()));
  const sheet = compact ? await page.locator('#mobile-navigation').getByRole('link').filter({ visible: true }).evaluateAll((links) => links.map((link) => link.textContent.trim())) : [];
  if (compact) await toggle.click();
  return { compact, items: compact ? sheet : names };
}
async function axeViolations(page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  return results.violations.map(({ id, nodes }) => `${id}: ${nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`);
}
async function settle(page) { await page.waitForLoadState('networkidle'); await expect(page.getByRole('status').filter({ hasText: 'Loading' })).toHaveCount(0); }

for (const role of ['student', 'teacher']) for (const viewport of VIEWPORTS) {
  test(`${role} at ${viewport.name}px: pages fit, navigation is the same everywhere, no console errors, no axe violations (light and dark)`, async ({ page }) => {
    test.setTimeout(240_000);
    const errors = [], problems = [];
    watch(page, errors);
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await signIn(page, users[role]);
    let baseline;
    for (const theme of THEMES) {
      await page.evaluate((value) => localStorage.setItem('anatolearn_theme', value), theme);
      for (const [name, path] of PAGES) {
        await go(page, path);
        await settle(page);
        const dark = await page.evaluate(() => document.documentElement.classList.contains('dark'));
        if (dark !== (theme === 'dark')) problems.push(`${name}: theme ${theme} not applied`);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        if (overflow > 0) problems.push(`${name} ${theme}: page is ${overflow}px wider than the window`);
        const nav = await navigationItems(page);
        baseline ??= nav;
        if (JSON.stringify(nav) !== JSON.stringify(baseline)) problems.push(`${name} ${theme}: navigation differs (${nav.items.join(', ')})`);
        for (const violation of await axeViolations(page)) problems.push(`${name} ${theme}: axe ${violation}`);
        // The selected programme's name is readable in full (the selector used to cut "Physiotherapy" to "Physiotherap" at 375 px).
        const clipped = await page.getByRole('combobox', { name: 'Selected programme' }).evaluate((select) => {
          const style = getComputedStyle(select), canvas = document.createElement('canvas').getContext('2d');
          canvas.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
          const text = canvas.measureText(select.selectedOptions[0]?.textContent || '').width;
          const room = select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 20;   // 20 px for the arrow
          return text > room ? `${Math.round(text)}px of text in ${Math.round(room)}px` : null;
        });
        if (clipped) problems.push(`${name} ${theme}: programme name is clipped (${clipped})`);
        // The same page header on every list page (NFR-2): on a phone the upload button sits under the title, not squeezed beside it.
        if (role === 'teacher' && viewport.width < 640 && ['models', 'videos', 'library'].includes(name)) {
          const heading = await page.locator('main h1').boundingBox(), button = await page.getByRole('button', { name: /Upload/ }).first().boundingBox();
          if (button.y < heading.y + heading.height) problems.push(`${name} ${theme}: the upload button is beside the title instead of under it`);
        }
        await page.screenshot({ path: join(shots, `${role}-${viewport.name}-${theme}-${name}.png`) });
      }
    }
    expect(baseline.items.length, 'the navigation lists the five sections').toBeGreaterThanOrEqual(5);
    expect(problems).toEqual([]);
    expect(errors, 'console and page errors').toEqual([]);
  });
}

// NFR-29: text on the viewer's translucent panels. The panels are 80 to 95 percent opaque and the 3D scene shows through the rest, so
// the contrast is worked out against the two worst backgrounds a scene can put behind them (pure white and pure black), not just
// against the page colour. Every visible text element inside the panels is measured.
const contrastOfPanels = (page) => page.evaluate(() => {
  // Computed colours can be oklab()/oklch()/color-mix(); a canvas turns any of them into plain sRGB. Alpha is taken from the string
  // when it has one so it is not rounded to 8 bits.
  const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const parse = (value) => {
    if (!value || value === 'transparent') return null;
    context.clearRect(0, 0, 1, 1); context.fillStyle = '#000'; context.fillStyle = value; context.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
    const alpha = value.match(/\/\s*([0-9.]+%?)\s*\)\s*$/);
    return { r, g, b, a: alpha ? (alpha[1].endsWith('%') ? parseFloat(alpha[1]) / 100 : parseFloat(alpha[1])) : a / 255 };
  };
  const over = (top, bottom) => ({ r: top.r * top.a + bottom.r * (1 - top.a), g: top.g * top.a + bottom.g * (1 - top.a), b: top.b * top.a + bottom.b * (1 - top.a), a: 1 });
  const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  // Background layers behind an element, nearest first, up to and including the first opaque one.
  const backgroundsFrom = (element) => { const layers = []; for (let node = element; node; node = node.parentElement) { const c = parse(getComputedStyle(node).backgroundColor); if (c && c.a > 0) { layers.push(c); if (c.a >= 1) break; } } return layers; };
  const out = [];
  for (const element of document.querySelectorAll('body *')) {
    if (![...element.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    const box = element.getBoundingClientRect(); if (!box.width || !box.height) continue;
    const style = getComputedStyle(element); if (style.visibility === 'hidden' || style.opacity === '0') continue;
    const layers = backgroundsFrom(element);
    if (!layers.some((layer) => layer.a < 1)) continue;   // sits on an opaque background: the page's normal contrast rules apply (axe)
    const color = parse(style.color); if (!color) continue;
    const size = parseFloat(style.fontSize), bold = Number(style.fontWeight) >= 700, large = size >= 24 || (size >= 18.66 && bold);
    for (const [name, backdrop] of [['white', { r: 255, g: 255, b: 255, a: 1 }], ['black', { r: 0, g: 0, b: 0, a: 1 }]]) {
      let base = backdrop; for (let i = layers.length - 1; i >= 0; i--) base = over(layers[i], base);
      const text = color.a < 1 ? over(color, base) : color;
      out.push({ text: element.textContent.trim().slice(0, 40), backdrop: name, ratio: Math.round(ratio(text, base) * 100) / 100, needed: large ? 3 : 4.5 });
    }
  }
  const lowest = out.reduce((low, m) => (m.ratio < low.ratio ? m : low), { ratio: Infinity });
  return { measured: out.length, lowest, failing: out.filter((m) => m.ratio < m.needed) };
});

for (const viewport of VIEWPORTS) {
  test(`viewer panels at ${viewport.name}px keep readable text on a translucent background in light and dark`, async ({ page }) => {
    test.setTimeout(120_000);
    const errors = [], problems = [];
    watch(page, errors);
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await signIn(page, users.student);
    for (const theme of THEMES) {
      await page.evaluate((value) => localStorage.setItem('anatolearn_theme', value), theme);
      await go(page, `/3dviewer/${modelId}`);
      await expect(page.locator('canvas').first()).toBeAttached();
      await expect(page.getByText('Loading model...')).toHaveCount(0);
      const item = page.getByRole('button', { name: new RegExp(`\\d+\\. Biceps ${stamp}$`) });
      if (!(await item.isVisible())) await page.getByRole('button', { name: /annotations|\(\d+\)/i }).first().click().catch(() => {});
      await expect(item).toBeVisible();
      await item.click();
      await expect(page.getByRole('region', { name: `Annotation details: Biceps ${stamp}` })).toBeVisible();
      const result = await contrastOfPanels(page);
      expect(result.measured, `${theme}: text on translucent panels was found and measured`).toBeGreaterThan(6);
      test.info().annotations.push({ type: 'lowest-contrast', description: `${viewport.name}px ${theme}: ${result.lowest.ratio}:1 ("${result.lowest.text}" over ${result.lowest.backdrop}) from ${result.measured} measurements` });
      for (const m of result.failing) problems.push(`${theme} over ${m.backdrop}: "${m.text}" is ${m.ratio}:1, needs ${m.needed}:1`);
      const violations = await axeViolations(page);
      for (const violation of violations) problems.push(`${theme}: axe ${violation}`);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (overflow > 0) problems.push(`${theme}: viewer page is ${overflow}px wider than the window`);
      await page.screenshot({ path: join(shots, `student-${viewport.name}-${theme}-viewer.png`) });
    }
    expect(problems).toEqual([]);
    expect(errors, 'console and page errors').toEqual([]);
  });
}

// NFR-3: the control that has the keyboard focus is visibly marked (an outline or a ring) in both themes, on the main pages.
for (const role of ['student', 'teacher']) {
  test(`${role}: every control reached with the Tab key shows a focus indicator in light and dark`, async ({ page }) => {
    test.setTimeout(180_000);
    const problems = [];
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, users[role]);
    for (const theme of THEMES) {
      await page.evaluate((value) => localStorage.setItem('anatolearn_theme', value), theme);
      for (const [name, path] of PAGES.filter(([n]) => ['dashboard', 'models', 'videos', 'quizzes', 'library'].includes(n))) {
        await go(page, path); await settle(page);
        await page.locator('body').click({ position: { x: 1, y: 1 } });
        let reached = 0;
        for (let i = 0; i < 14; i++) {
          await page.keyboard.press('Tab');
          const info = await page.evaluate(() => {
            const el = document.activeElement; if (!el || el === document.body) return null;
            const s = getComputedStyle(el), box = el.getBoundingClientRect();
            const ring = (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || (s.boxShadow && s.boxShadow !== 'none');
            return { label: (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 30), tag: el.tagName.toLowerCase(), ring: Boolean(ring), visible: box.width > 0 && box.height > 0 };
          });
          if (!info || !info.visible) continue;
          reached++;
          if (!info.ring) problems.push(`${name} ${theme}: ${info.tag} "${info.label}" has focus but no visible indicator`);
        }
        expect(reached, `${name} ${theme}: the Tab key reaches controls`).toBeGreaterThan(5);
      }
    }
    expect(problems).toEqual([]);
  });
}
