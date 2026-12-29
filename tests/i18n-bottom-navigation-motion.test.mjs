import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(
  new URL('../src/components/AppBottomNavigation.tsx', import.meta.url),
  'utf8',
);

test('bottom navigation motion only runs after an explicit tab change', () => {
  assert.match(source, /const pendingMotionTabRef = useRef<AppTab \| null>\(null\)/);
  assert.match(source, /if \(tab === activeTab\) \{[\s\S]*pendingMotionTabRef\.current = null;[\s\S]*return;/);
  assert.match(source, /pendingMotionTabRef\.current = tab;/);
  assert.match(source, /const pendingTab = pendingMotionTabRef\.current;/);
  assert.match(source, /if \(pendingTab !== activeTab\) return;/);
  assert.match(source, /pendingMotionTabRef\.current = null;/);
});

test('tab motion preserves existing lazy navigation and rapid-tap protections', () => {
  assert.match(source, /if \(navigationRequestRef\.current !== requestId\) return;/);
  assert.match(source, /startTransition\(\(\) => \{\s*onChange\(tab\);\s*\}\);/);
  assert.match(source, /window\.scrollTo\(\{ top: 0, left: 0, behavior: 'auto' \}\);/);
  assert.match(source, /preloadTabModule\(tab\)/);
});

test('tab content uses subtle pre-paint motion without transforming modal roots', () => {
  assert.match(source, /useLayoutEffect\(\(\) => \{/);
  assert.match(source, /home: '\.missionCard'/);
  assert.match(source, /guide: '\.networkCard'/);
  assert.match(source, /\.leaderboardPage > \.impactCard/);
  assert.match(source, /\.leaderboardPage > \.rankingCard/);
  assert.match(source, /\.settingsPage > header/);
  assert.match(source, /\.settingsPage > \.settingsCard/);
  assert.match(source, /\{ opacity: 0, transform: 'translateY\(5px\)' \}/);
  assert.match(source, /\{ opacity: 1, transform: 'translateY\(0\)' \}/);
  assert.match(source, /const TAB_ENTER_DURATION_MS = 160;/);
  assert.doesNotMatch(source, /will-change/);
  assert.doesNotMatch(source, /framer-motion/);
});

test('bottom navigation uses one measured sliding indicator', () => {
  assert.match(source, /const NAV_INDICATOR_DURATION_MS = 210;/);
  assert.match(source, /const NAV_INDICATOR_EASING = 'cubic-bezier\(\.22,1,\.36,1\)'/);
  assert.match(source, /className="activeIndicator"/);
  assert.match(source, /data-veinvite-visual-tab=\{visualTab\}/);
  assert.match(source, /const trackRect = track\.getBoundingClientRect\(\);/);
  assert.match(source, /const buttonRect = button\.getBoundingClientRect\(\);/);
  assert.match(source, /new ResizeObserver\(syncWithoutMotion\)/);
  assert.match(source, /setVisualTarget\(tab\);[\s\S]*pendingMotionTabRef\.current = tab;/);
  assert.match(source, /className=\{visualTab === tab \? 'visualActive' : ''\}/);
  assert.match(source, /aria-current=\{activeTab === tab \? 'page' : undefined\}/);
  assert.doesNotMatch(source, /button\.active\s*\{[^}]*background:/);
});

test('bottom navigation alignment uses equal columns and icons whose names are read aloud', () => {
  assert.match(source, /grid-template-columns: repeat\(4,minmax\(0,1fr\)\);/);
  assert.match(source, /grid-template-rows: 25px;/);
  assert.match(source, /className="navIcon"/);
  assert.match(source, /className="navLabel"/);
  assert.match(source, /\.navIcon \{ width: 25px; height: 25px; display: block; line-height: 0; \}/);
  assert.match(source, /\.navLabel \{[^}]*clip-path: inset\(50%\); \}/);
  assert.match(source, /title=\{tab === 'guide' \? network\.navLabel : labels\[tab\]\}/);
  assert.match(source, /\.navIcon :global\(svg\) \{ display: block; width: 25px; height: 25px; \}/);

  assert.match(
    source,
    /\.bottomNavigation > div \{[^}]*min-height: 52px[^}]*margin: 0 auto/,
  );
  assert.doesNotMatch(
    source,
    /\.bottomNavigation\[data-veinvite-active-tab='guide'\]/,
  );
  assert.doesNotMatch(
    source,
    /@media \(min-width: 561px\)[\s\S]*padding-left: 5px/,
  );
});

test('tab, indicator and button motion respect reduced-motion preferences', () => {
  const reducedMotionMatches = source.match(/prefers-reduced-motion: reduce/g) ?? [];
  assert.ok(reducedMotionMatches.length >= 2);
  assert.match(source, /window\.matchMedia\?\.\('\(prefers-reduced-motion: reduce\)'\)\.matches/);
  assert.match(source, /transition: color 180ms ease, transform 90ms ease;/);
  assert.match(source, /button:active \{ transform: scale\(\.94\); \}/);
  assert.match(source, /\.activeIndicator \{ transition: none !important; \}/);
  assert.match(source, /button \{ transition: none; \}/);
  assert.match(source, /button:active \{ transform: none; \}/);
});


test('Network does not move the shared bottom navigation into the content shell on desktop', () => {
  assert.doesNotMatch(source, /bottomNavigation\[data-veinvite-active-tab='guide'\][^{]*\{[^}]*position:\s*absolute/);
});
