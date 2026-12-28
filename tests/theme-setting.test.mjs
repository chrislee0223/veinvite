import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync('src/lib/theme.ts', 'utf8');
const { THEME_BOOT_SCRIPT } = await import('../src/lib/theme.ts');

function boot(stored, phoneIsLight) {
  let theme = null;
  const matchMedia = () => ({ matches: phoneIsLight });
  vm.runInNewContext(THEME_BOOT_SCRIPT, {
    localStorage: { getItem: () => { if (stored === Error) throw new Error('blocked'); return stored; } },
    window: { matchMedia }, matchMedia,
    document: { documentElement: { setAttribute: (_, value) => { theme = value; } } },
  });
  return theme;
}

test('the first paint follows the phone unless the person chose', () => {
  assert.equal(boot(null, true), 'light');
  assert.equal(boot(null, false), 'dark');
  assert.equal(boot('auto', true), 'light');
  assert.equal(boot('dark', true), 'dark');
  assert.equal(boot('light', false), 'light');
  assert.equal(boot(Error, true), 'light');
});

test('the theme is set before the body and the wallet window follows it', () => {
  const layout = readFileSync('src/app/layout.tsx', 'utf8');
  assert.ok(layout.indexOf('THEME_BOOT_SCRIPT }}') > 0);
  assert.ok(layout.indexOf('THEME_BOOT_SCRIPT }}') < layout.indexOf('<body>'));
  assert.match(readFileSync('src/components/VeChainProvider.tsx', 'utf8'), /darkMode=\{!light\}/);
  assert.match(source, /addEventListener\?\.\('change', update\)/);
});

test('every language names the three choices', () => {
  const locales = [...readFileSync('src/lib/i18n/locales.ts', 'utf8').matchAll(/locale: '([^']+)'/g)].map((m) => m[1]);
  const copy = readFileSync('src/lib/i18n/themeCopy.ts', 'utf8');
  for (const locale of new Set(locales)) {
    assert.match(copy, new RegExp(`\\n  '?${locale}'?: \\['[^']+', '[^']+', '[^']+', '[^']+'\\],`), locale);
  }
});
