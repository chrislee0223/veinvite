import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const route = readFileSync('src/app/api/invites/mine/route.ts', 'utf8');
const card = readFileSync('src/components/game/MyMission.tsx', 'utf8');
const home = readFileSync('src/components/HomeClient.tsx', 'utf8');

test('own mission lookup answers only the signed-in wallet and never writes', () => {
  const session = route.indexOf('await requireWalletSession({ request, expectedWallet: wallet })');
  const read = route.indexOf(".from('invitations')");
  assert.ok(session > 0 && read > session);
  assert.match(route, /\.eq\('invitee_wallet', wallet\)/);
  assert.match(route, /\.eq\('status', 'ACTIVATING'\)/);
  assert.doesNotMatch(route, /\.(insert|update|upsert|delete)\(|syncInvitation/);
  assert.doesNotMatch(route, /inviter_wallet/);
  assert.match(route, /'Cache-Control': 'no-store'/);
});

test('own mission lookup shows the current attempt, not an expired one', () => {
  assert.match(route, /readMissionAttemptDisplays\(\[row\]\)/);
  assert.match(route, /applyAttemptDisplay\(row, attempts\.get\(row\.invite_code\)\)/);
});

test('home offers the way back without waiting for it or competing with its main button', () => {
  assert.match(home, /activeTab==='home'&&wallet&&<MyMission key=\{wallet\}/);
  assert.match(card, /if \(!mission\) return null;/);
  assert.match(card, /className="gx-btn quiet" href=\{`\/i\/\$\{mission\.code\}`\}/);
});
