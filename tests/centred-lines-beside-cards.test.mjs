import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// Every direct child of a .gx screen is centred with an automatic side margin. A rule for its text elements
// that also sets the side margins wins over that, and the line drifts to the edge of a wide window.
test('text rules of the new screens leave the side margins alone', () => {
  const css = readFileSync(new URL('../src/app/game-ui.css', import.meta.url), 'utf8');
  assert.match(css, /\.gx > \* \{[^}]*margin-inline: auto/);
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, selector]) => /\.gx (h1|h2|p)(,|\s*$)/.test(selector.trim()));
  assert.ok(rules.length >= 3);
  for (const [, selector, body] of rules) assert.doesNotMatch(body, /(^|[\s;])margin(-inline|-left|-right)?\s*:/, selector.trim());
});
