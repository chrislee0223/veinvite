// Read-only diagnostic, never a payout or finality authority.
// No wallet, key, service token, database access, or transaction submission.
const nodes = [
  'https://mainnet.vechain.org',
  'https://mainnet.veblocks.net',
  'https://de.node.vechain.energy',
];
const txId = (process.env.REWARD_PROBE_TX_ID ?? '').trim();
if (txId && !/^0x[0-9a-fA-F]{64}$/.test(txId)) throw new Error('Invalid public transaction ID');
async function get(node, path) {
  const response = await fetch(node + path, {
    signal: AbortSignal.timeout(12_000),
    redirect: 'error',
    headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
  });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return response.json();
}
function block(raw) {
  if (!raw || !/^0x[0-9a-fA-F]{64}$/.test(raw.id) ||
      !Number.isSafeInteger(raw.number) || !Number.isSafeInteger(raw.timestamp)) throw new Error('Invalid block response');
  return { id: raw.id, number: raw.number, timestamp: raw.timestamp, isFinalized: raw.isFinalized ?? null, isTrunk: raw.isTrunk ?? null };
}
const results = await Promise.all(nodes.map(async node => {
  try {
    const [genesisRaw, bestRaw, finalizedRaw, receipt] = await Promise.all([
      get(node,'/blocks/0'), get(node,'/blocks/best'), get(node,'/blocks/finalized'),
      txId ? get(node,'/transactions/' + txId + '/receipt').catch(() => null) : null,
    ]);
    const genesis = block(genesisRaw), best = block(bestRaw), finalized = block(finalizedRaw);
    if (genesis.number !== 0 || finalized.number > best.number || finalized.isFinalized === false || finalized.isTrunk === false) throw new Error('Inconsistent chain head');
    let receiptEvidence = null;
    if (receipt && receipt.meta && receipt.meta.txID?.toLowerCase() === txId.toLowerCase()) {
      const canonical = block(await get(node,'/blocks/' + receipt.meta.blockNumber));
      receiptEvidence = { blockNumber: receipt.meta.blockNumber, reverted: receipt.reverted,
        canonical: canonical.id === receipt.meta.blockID && canonical.isTrunk !== false,
        atOrBelowFinalizedHead: receipt.meta.blockNumber <= finalized.number };
    }
    return { node, genesisId: genesis.id, best, finalized, lagBlocks: best.number - finalized.number, finalizedAgeSeconds: Math.floor(Date.now()/1000) - finalized.timestamp, receiptEvidence };
  } catch (error) { return { node, error: error instanceof Error ? error.message : String(error) }; }
}));
console.log(JSON.stringify({ checkedAt: new Date().toISOString(), results }, null, 2));
const valid = results.filter(row => 'genesisId' in row);
if (valid.length < 2 || new Set(valid.map(row => row.genesisId)).size !== 1) {
  console.warn('Independent matching-chain observations incomplete; do not infer payout finality.');
}
