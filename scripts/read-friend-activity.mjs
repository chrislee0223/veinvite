// Shows, per VeBetterDAO round, whether wallets did better actions and voted. For rounds before 131, which the database does not hold.
// Read-only: it signs nothing, needs no credentials and does not touch the database.
// Usage: node scripts/read-friend-activity.mjs <first round> <wallet> [wallet ...]
// Cell: action score of that round (100 = one basic action), "+V" = voted in it, "." = neither.
// A score is not proof of a B3TR reward: the app's own activity rule asks for a dApp reward and a vote in the same round.
import {Interface} from 'ethers';

const NODE = 'https://mainnet.vechain.org';
const VOTING = '0x89a00bb0947a30ff95beef77a66aede3842fe5b7'; // Both as in src/lib/vebetter/network.ts.
const PASSPORT = '0x35a267671d8edd607b2056a9a13e7ba7cf53c8b3';
const BATCH = 100;
const abi = new Interface([
  'function currentRoundId() view returns (uint256)',
  'function hasVoted(uint256, address) view returns (bool)',
  'function userRoundScore(address, uint256) view returns (uint256)',
]);

async function read(calls) {
  const out = [];
  for (let start = 0; start < calls.length; start += BATCH) {
    const part = calls.slice(start, start + BATCH);
    const response = await fetch(NODE + '/accounts/*?revision=best', {method: 'POST', signal: AbortSignal.timeout(20000),
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({clauses: part.map(([to, name, args]) => ({to, value: '0x0', data: abi.encodeFunctionData(name, args)}))})});
    if (!response.ok) throw new Error('NODE_' + response.status);
    const results = await response.json();
    if (results.length !== part.length) throw new Error('INCOMPLETE_ANSWER');
    results.forEach((result, index) => {
      if (result.reverted || result.vmError) throw new Error('CALL_FAILED_' + part[index][1]);
      out.push(abi.decodeFunctionResult(part[index][1], result.data)[0]);
    });
  }
  return out;
}

const first = Number(process.argv[2]);
const wallets = process.argv.slice(3).map((wallet) => wallet.toLowerCase());
if (!Number.isSafeInteger(first) || first < 1 || !wallets.length || wallets.some((wallet) => !/^0x[0-9a-f]{40}$/.test(wallet))) {
  throw new Error('Usage: node scripts/read-friend-activity.mjs <first round> <wallet> [wallet ...]');
}
const current = Number((await read([[VOTING, 'currentRoundId', []]]))[0]);
if (first > current) throw new Error('The running round is ' + current);
const rounds = Array.from({length: current - first + 1}, (_, index) => first + index);
const pairs = wallets.flatMap((wallet) => rounds.map((round) => [wallet, round]));
const answers = await read(pairs.flatMap(([wallet, round]) => [
  [PASSPORT, 'userRoundScore', [wallet, round]], [VOTING, 'hasVoted', [round, wallet]]]));

console.log(['wallet', ...rounds].join('\t'));
wallets.forEach((wallet, row) => {
  console.log([wallet.slice(0, 6) + '..' + wallet.slice(-4), ...rounds.map((_, column) => {
    const at = 2 * (row * rounds.length + column);
    return (Number(answers[at]) || '') + (answers[at + 1] ? '+V' : '') || '.';
  })].join('\t'));
});
