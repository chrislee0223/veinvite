import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const base = new URL('../src/', import.meta.url);
const WALLET = '0x1111111111111111111111111111111111111111';
const SECOND = '0x2222222222222222222222222222222222222222';
const INVITE = 'ABCDEFG';
const CALLBACK = 'https://veinvite.vercel.app/api/rewards/x-promotion/x-connect/callback';

function compile(relative) {
  const source = readFileSync(new URL(relative, base), 'utf8');
  return ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
}
const oauthCompiled = compile('lib/rewards/rewardXPromotionOAuth.ts');
const callbackCompiled = compile('app/api/rewards/x-promotion/x-connect/callback/route.ts');

function setup({
  sessionWallet = WALLET, stateOverride = null,
  privateAccount = false, missingPrivacy = false, existingAuthor = null,
  returnedAuthor = '1234567890', noSession = false,
  insertConflict = false, provider = null, cookieGone = false, browserLink = undefined, tokenFailure = null, proofConflict = false, proofAuthor = null, offerWallet = WALLET,
  preflightReady = true, preflightError = false, identityError = null, proofError = null,
} = {}) {
  const env = {
    NODE_ENV: 'production', X_OAUTH_CLIENT_ID: 'oauth-client',
    X_OAUTH_STATE_SECRET: 'a-random-long-secret-with-32-characters-and-more',
    X_OAUTH_REDIRECT_URI: CALLBACK,
  };
  const oauth = {};
  vm.runInNewContext(oauthCompiled, {
    exports: oauth, Buffer, Date, URL, URLSearchParams,
    process: { env }, require(id) {
      if (id === 'server-only') return {};
      if (id === 'node:crypto') return require('node:crypto');
      throw new Error(id);
    },
  });

  const flow = oauth.createXConnectState(WALLET, INVITE, browserLink);
  const cookie = oauth.signXConnectState(flow, env.X_OAUTH_STATE_SECRET);
  const records = [];
  class WalletAuthenticationError extends Error {}
  const url = new URL(CALLBACK);
  url.searchParams.set('state', stateOverride ?? flow.state);
  url.searchParams.set('code', 'OAuth-code-from-X-12345');
  if (provider) url.searchParams.set('error', provider);
  const stats = { tokenCalls: 0, meCalls: 0, insertCount: 0, proofWrites: 0, preflightCalls: 0 };
  const supabaseAdmin = {
    async rpc(name) {
      assert.equal(name, 'reward_x_promotion_oauth_write_ready_v1');
      stats.preflightCalls++;
      return {
        data: preflightReady,
        error: preflightError ? { code: '42501' } : null,
      };
    },
    from(table) {
      if (table === 'reward_x_promotion_opportunities') {
        return {
          select() { return this; }, eq() { return this; },
          async maybeSingle() { return { data: { recipient_wallet: offerWallet, policy_version: 'x-promotion-additive-v2' }, error: null }; },
        };
      }
      if (table === 'reward_x_promotion_oauth_proofs') {
        return {
          select() { return this; }, eq() { return this; },
          async maybeSingle() {
            return { data: proofAuthor ? { x_author_id: proofAuthor } : null, error: null };
          },
          async insert(value) {
            stats.proofWrites++;
            assert.equal(value.recipient_wallet, WALLET);
            assert.equal(value.x_author_id, returnedAuthor);
            assert.equal(value.proof_method, 'OAUTH2_PKCE');
            return { error: proofError ?? (proofConflict ? { code: '23505', message: 'proof conflict' } : null) };
          },
        };
      }
      assert.equal(table, 'reward_x_promotion_x_identities');
      return {
        select() { return this; }, eq() { return this; },
        async maybeSingle() {
          return { data: existingAuthor ? { x_author_id: existingAuthor } : null, error: null };
        },
        async insert(_value) {
          stats.insertCount++;
          assert.equal(_value.recipient_wallet, WALLET);
          assert.equal(_value.x_author_id, returnedAuthor);
          assert.equal(_value.policy_version, 'x-promotion-additive-v2');
          return { error: identityError ?? (insertConflict ? { code: '23505', message: 'duplicate' } : null) };
        },
      };
    },
  };
  const exports = {};
  vm.runInNewContext(callbackCompiled, {
    exports, Buffer, Date, URL, URLSearchParams, AbortController,
    setTimeout, clearTimeout, console: { error() {} }, process: { env },
    require(id) {
      if (id === 'next/server') return {
        NextResponse: {
          redirect(value) {
            const output = {
              redirectUrl: String(value),
              cookies: { set(...args) { output.cookieSet = args; } },
              headers: { set() {} },
            };
            return output;
          },
        },
      };
      if (id === '@/lib/rewards/rewardXPromotionOAuth') return oauth;
      if (id === '@/lib/rewards/rewardXConnectRecord') return {
        async recordXConnect(_request, event, result, detail, state) { records.push({ event, result, detail, state }); },
      };
      if (id === '@/lib/rewards/rewardXPromotionApiBudget') return {
        async reserveXApiReadBudget(kind) { assert.equal(kind,'OAUTH_USER'); return true; },
      };
      if (id === '@/lib/vebetter/network') return {
        getVeBetterNetworkConfig: () => ({ network: 'mainnet' }),
      };
      if (id === '@/lib/supabaseServer') return { supabaseAdmin };
      if (id === '@/lib/walletAuthServer') return {
        WalletAuthenticationError,
        async requireWalletSession() {
          if (noSession) throw new WalletAuthenticationError('no session');
          return { walletAddress: sessionWallet };
        },
      };
      throw new Error(id);
    },
    fetch: async (resource, init) => {
      if (String(resource).endsWith('/2/oauth2/token')) {
        stats.tokenCalls++;
        assert.equal(init.method, 'POST');
        assert.ok(init.body.includes('code_verifier='));
        if (tokenFailure) return { ok: false, status: tokenFailure.status, async json() { return { error: tokenFailure.error }; } };
        return { ok: true, async json() { return { access_token: 'temporary-oauth-token', token_type: 'bearer' }; } };
      }
      assert.match(String(resource), /\/2\/users\/me\?/);
      stats.meCalls++;
      assert.equal(init.headers.Authorization, 'Bearer temporary-oauth-token');
      return { ok: true, async json() { return { data: { id: returnedAuthor, ...(missingPrivacy ? {} : { protected: privateAccount }) } }; } };
    },
  });
  const request = {
    nextUrl: url,
    cookies: { get(name) {
      assert.match(name, /x_connect/);
      return cookieGone ? undefined : { value: cookie };
    } },
  };
  return { run: () => exports.GET(request), stats, records };
}

function status(response) {
  const url = new URL(response.redirectUrl);
  assert.equal(url.origin, 'https://veinvite.vercel.app');
  assert.equal(url.pathname, '/');
  assert.equal(response.cookieSet[1], '');
  assert.equal(response.cookieSet[2].maxAge, 0);
  return url.searchParams.get('xConnect');
}

test('valid OAuth result immutably binds verified X author to wallet', async () => {
  const x = setup();
  assert.equal(status(await x.run()), 'connected');
  assert.equal(x.stats.tokenCalls, 1);
  assert.equal(x.stats.meCalls, 1);
  assert.equal(x.stats.insertCount, 1);
  assert.equal(x.stats.proofWrites, 1);
  assert.equal(x.stats.preflightCalls, 1);
});

test('state mismatch is rejected before any X API call', async () => {
  const x = setup({ stateOverride: 'invalid-oauth-state' });
  assert.equal(status(await x.run()), 'invalid');
  assert.equal(x.stats.tokenCalls, 0);
  assert.equal(x.stats.insertCount, 0);
});

test('wallet change during OAuth callback prevents binding', async () => {
  const x = setup({ sessionWallet: SECOND });
  assert.equal(status(await x.run()), 'wallet');
  assert.equal(x.stats.tokenCalls, 0);
  assert.equal(x.stats.insertCount, 0);
});

test('expired or revoked wallet session prevents binding', async () => {
  const x = setup({ noSession: true });
  assert.equal(status(await x.run()), 'wallet');
  assert.equal(x.records[0].detail, 'no_wallet_login');
  assert.equal(x.stats.tokenCalls, 0);
  assert.equal(x.stats.insertCount, 0);
});

test('private X accounts cannot be linked for public Post rewards', async () => {
  const x = setup({ privateAccount: true });
  assert.equal(status(await x.run()), 'private');
  assert.equal(x.stats.insertCount, 0);
});

test('existing wallet cannot silently rebind to different X account', async () => {
  const x = setup({ existingAuthor: '99999999' });
  assert.equal(status(await x.run()), 'conflict');
  assert.equal(x.stats.insertCount, 0);
});

test('existing matching wallet-author pair is idempotent', async () => {
  const x = setup({ existingAuthor: '1234567890' });
  assert.equal(status(await x.run()), 'connected');
  assert.equal(x.stats.insertCount, 0);
  assert.equal(x.stats.proofWrites, 1);
});

test('another wallet already holding author id causes DB conflict', async () => {
  const x = setup({ insertConflict: true });
  assert.equal(status(await x.run()), 'conflict');
  assert.equal(x.stats.insertCount, 1);
});

test('opportunity owner mismatch aborts before OAuth token exchange', async () => {
  const x = setup({ offerWallet: SECOND });
  assert.equal(status(await x.run()), 'offer');
  assert.equal(x.stats.tokenCalls, 0);
});

test('existing manual URL binding upgrades only after real provider OAuth', async () => {
  const x = setup({ existingAuthor: '1234567890' });
  assert.equal(status(await x.run()), 'connected');
  assert.equal(x.stats.insertCount, 0);
  assert.equal(x.stats.proofWrites, 1);
});

test('verified OAuth proof can be replayed idempotently but not rewritten', async () => {
  const x = setup({ existingAuthor: '1234567890', proofAuthor: '1234567890' });
  assert.equal(status(await x.run()), 'connected');
  assert.equal(x.stats.proofWrites, 0);
});

test('stored OAuth proof for another X author fails closed', async () => {
  const x = setup({ existingAuthor: '1234567890', proofAuthor: '9999999999' });
  assert.equal(status(await x.run()), 'conflict');
  assert.equal(x.stats.proofWrites, 0);
});

test('a conflicting OAuth proof cannot be silently overwritten', async () => {
  const x = setup({ proofConflict: true });
  assert.equal(status(await x.run()), 'conflict');
  assert.equal(x.stats.proofWrites, 1);
});

test('X privacy status must be explicit, missing protected field fails closed', async () => {
  const x = setup({ missingPrivacy: true });
  assert.equal(status(await x.run()), 'private');
  assert.equal(x.stats.insertCount, 0);
  assert.equal(x.stats.proofWrites, 0);
});

test('missing X identity INSERT permission halts before token exchange and any paid API read', async () => {
  const x = setup({ preflightReady: false });
  assert.equal(status(await x.run()), 'unavailable');
  assert.equal(x.stats.preflightCalls, 1);
  assert.equal(x.stats.tokenCalls, 0);
  assert.equal(x.stats.meCalls, 0);
  assert.equal(x.stats.insertCount, 0);
  assert.equal(x.stats.proofWrites, 0);
});

test('database preflight RPC failure also fails closed without paid X calls', async () => {
  const x = setup({ preflightError: true });
  assert.equal(status(await x.run()), 'unavailable');
  assert.equal(x.stats.preflightCalls, 1);
  assert.equal(x.stats.tokenCalls, 0);
  assert.equal(x.stats.meCalls, 0);
  assert.equal(x.stats.proofWrites, 0);
});

test('every ending is recorded once with the reason, and nothing about the person', async () => {
  for (const [options, result, detail] of [
    [{}, 'connected', 'none'],
    [{ provider: 'access_denied' }, 'invalid', 'x_access_denied'],
    [{ cookieGone: true }, 'invalid', 'no_cookie'],
    [{ tokenFailure: { status: 401, error: 'unauthorized_client' } }, 'provider', 'token_http_401_unauthorized_client'],
  ]) {
    const x = setup(options);
    assert.equal(status(await x.run()), result);
    assert.equal(x.records.length, 1);
    assert.equal(x.records[0].result, result);
    assert.equal(x.records[0].detail, detail);
    assert.doesNotMatch(JSON.stringify(x.records), /0x1111|ABCDEFG|OAuth-code|temporary/u);
  }
});

test('a connection begun from a browser link needs no wallet login and returns to that page', async () => {
  const x = setup({ noSession: true, browserLink: 'signed.link' });
  const url = new URL((await x.run()).redirectUrl);
  assert.equal(url.pathname, '/x-connect');
  assert.equal(url.searchParams.get('t'), 'signed.link');
  assert.equal(url.searchParams.get('xConnect'), 'connected');
  assert.equal(x.stats.proofWrites, 1);
});

test('a browser link still needs the cookie of the same browser and the owner of the reward', async () => {
  for (const [options, result] of [[{ cookieGone: true }, 'invalid'], [{ stateOverride: 'x'.repeat(43) }, 'invalid'],
    [{ offerWallet: SECOND }, 'offer'], [{ existingAuthor: '99999999' }, 'conflict']]) {
    const x = setup({ noSession: true, browserLink: 'signed.link', ...options });
    assert.equal(new URL((await x.run()).redirectUrl).searchParams.get('xConnect'), result);
    assert.equal(x.stats.proofWrites, 0);
  }
});

test('connectionless account ownership conflict on identity or proof returns existing conflict feedback', async () => {
  for(const code of ['23505','P0001']){
    const error={code,message:'X_ACCOUNT_ALREADY_USED'};
    const identity=setup({identityError:error});
    assert.equal(status(await identity.run()),'conflict');
    assert.equal(identity.stats.proofWrites,0);
    const proof=setup({existingAuthor:'1234567890',proofError:error});
    assert.equal(status(await proof.run()),'conflict');
    assert.equal(proof.stats.proofWrites,1);
    const browser=setup({browserLink:'fixture-browser-link',identityError:error});
    const response=await browser.run();
    const url=new URL(response.redirectUrl);
    assert.equal(url.pathname,'/x-connect');
    assert.equal(url.searchParams.get('xConnect'),'conflict');
    assert.equal(response.cookieSet[2].maxAge,0);
  }
});
