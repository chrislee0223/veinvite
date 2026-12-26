// Prints the one statement that switches the five-level rewards on, with the round, first block and start time
// read from the chain. Read-only: it signs nothing, needs no credentials and does not touch the database.
// Usage: node scripts/read-five-level-start.mjs <round>
import {Interface} from 'ethers';

const NODE = 'https://mainnet.vechain.org';
const VOTING = '0x89a00bb0947a30ff95beef77a66aede3842fe5b7'; // As in src/lib/vebetter/network.ts.
const HOURS = 6; // switch_on_v1 refuses a later call.
const abi = new Interface(['function currentRoundId() view returns (uint256)', 'function roundSnapshot(uint256) view returns (uint256)']);

async function get(path, init) {
  const response = await fetch(NODE + path, {...init, signal: AbortSignal.timeout(15000)});
  if (!response.ok) throw new Error('NODE_' + response.status);
  return response.json();
}
async function call(name, args, revision) {
  const [result] = await get('/accounts/*?revision=' + revision, {method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({clauses: [{to: VOTING, value: '0x0', data: abi.encodeFunctionData(name, args)}]})});
  if (result.reverted || result.vmError) throw new Error('CALL_FAILED_' + name);
  return Number(abi.decodeFunctionResult(name, result.data)[0]);
}

const round = Number(process.argv[2]);
if (!Number.isSafeInteger(round) || round < 1) throw new Error('Usage: node scripts/read-five-level-start.mjs <round>');
const best = await get('/blocks/best');
const current = await call('currentRoundId', [], best.id);
if (current !== round) {
  console.error(`NOT NOW: the running round is ${current}, not ${round}.`);
  process.exit(1);
}
const first = await call('roundSnapshot', [round], best.id);
const block = await get('/blocks/' + first);
if (!block?.isTrunk || block.number !== first) throw new Error('START_BLOCK_UNAVAILABLE');
const age = (Date.now() / 1000 - block.timestamp) / 3600;
const opened = new Date(block.timestamp * 1000).toISOString();
console.error(`Round ${round} started at block ${first}, ${opened}, ${age.toFixed(2)} hours ago.`);
// A block this young can still be replaced. Its time would then differ from the recorded one.
if (best.number - first < 12) { console.error('NOT YET: wait two minutes and run again.'); process.exit(1); }
if (age >= HOURS) { console.error(`TOO LATE: more than ${HOURS} hours. Use the next round.`); process.exit(1); }
console.log(`SELECT veinvite_five_level.switch_on_v1(${round}, ${first}, '${opened}');`);
