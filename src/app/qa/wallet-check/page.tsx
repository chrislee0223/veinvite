import { readVeInviteRewardPoolStatus } from '@/lib/rewards/onchainPool';
import { rehearsalNetwork } from '@/lib/rewards/multilevelPreviewConfig';
import { prepareTestAppSigner } from '@/lib/rewards/testAppSigner';
import { supabaseAdmin } from '@/lib/supabaseServer';

export const dynamic = 'force-dynamic';

async function ready(check: () => Promise<boolean>) {
  try {
    return await check();
  } catch {
    return false;
  }
}

// Test app branch only. Shows whether a real test wallet can be paid here. No secret is shown.
export default async function WalletCheckPage() {
  const network = rehearsalNetwork();
  const payer = prepareTestAppSigner();
  const [ledger, registered, gas] = await Promise.all([
    ready(async () => Boolean(payer) && !(await supabaseAdmin.rpc('multilevel_preview_list_wallet_v2', {
      p_network: network, p_wallet: '0x0000000000000000000000000000000000000000',
    })).error),
    ready(async () => Boolean(payer) && (await readVeInviteRewardPoolStatus()).rewardDistributors
      .some(address => address.toLowerCase() === payer)),
    ready(async () => {
      if (!payer) return false;
      const response = await fetch('https://testnet.vechain.org/accounts/' + payer, {cache: 'no-store'});
      return BigInt((await response.json()).energy) >= 5n * 10n ** 18n;
    }),
  ]);
  const rows: [string, boolean][] = [
    ['테스트용 장부에 연결됨', ledger],
    ['지급 지갑이 리워드 지급자로 등록됨', registered],
    ['지급 지갑에 수수료가 있음', gas],
  ];
  return (
    <main style={{maxWidth: 480, margin: '0 auto', padding: '32px 20px', lineHeight: 1.7}}>
      <h1 style={{fontSize: 22, fontWeight: 700}}>테스트용 앱 준비 상태</h1>
      <ul style={{padding: 0, margin: '20px 0', listStyle: 'none'}}>
        {rows.map(([label, ok]) => <li key={label}>{ok ? '✅' : '⬜'} {label}</li>)}
      </ul>
      <p>지급 지갑 주소</p>
      <code style={{wordBreak: 'break-all', userSelect: 'all'}}>{payer ?? '아직 비밀 열쇠가 들어가지 않았어요.'}</code>
    </main>
  );
}
