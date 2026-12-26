export const TRANSFER_EVENT = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
export const GAS_TOKEN = '0x0000000000000000000000000000456e65726779';

type Log = {
  address?: string; topics?: string[]; data?: string;
  meta?: { blockNumber?: number; blockTimestamp?: number; txID?: string };
};
type Transfer = {
  sink: string; block: number; tx: string; second: number; amountWei: string;
};
export function matchReturnTransfers(
  wallet: string, b3tr: string, from: number, through: number,
  b3trLogs: Log[], gasLogs: Log[], excluded: Set<string>,
) {
  if (!/^0x[0-9a-f]{40}$/.test(wallet) || !/^0x[0-9a-f]{40}$/.test(b3tr) ||
      !Number.isSafeInteger(from) || !Number.isSafeInteger(through) || from <= 0 || through < from) {
    throw new Error('Bad return window');
  }
  function read(logs: Log[], token: string): Transfer[] {
    const transfers: Transfer[] = [];
    for (const log of logs) {
      const block = Number(log.meta?.blockNumber);
      const second = Number(log.meta?.blockTimestamp);
      const tx = log.meta?.txID?.toLowerCase() ?? '';
      const amount = log.data?.toLowerCase() ?? '';
      const [event, source, recipient] = (log.topics ?? []).map(t => t.toLowerCase());
      if (log.address?.toLowerCase() !== token || event !== TRANSFER_EVENT ||
          source !== '0x' + wallet.slice(2).padStart(64, '0') ||
          !/^0x0{24}[0-9a-f]{40}$/.test(recipient ?? '') ||
          !Number.isSafeInteger(block) || block < from || block > through ||
          !Number.isSafeInteger(second) || second <= 0 ||
          !/^0x[0-9a-f]{64}$/.test(tx) || !/^0x[0-9a-f]{64}$/.test(amount)) {
        throw new Error('Malformed or misattributed transfer');
      }
      const sink = '0x' + recipient.slice(-40);
      if (sink === wallet || excluded.has(sink) || BigInt(amount) === 0n) continue;
      transfers.push({ sink, block, tx, second, amountWei: BigInt(amount).toString() });
    }
    return transfers.sort((a,b) => a.second-b.second);
  }
  const gas = read(gasLogs, GAS_TOKEN);
  return read(b3trLogs, b3tr).map(token => ({
    token,
    gas: gas.find(g => g.sink === token.sink && g.tx !== token.tx &&
      g.block > token.block && g.second > token.second && g.second - token.second <= 300),
  }));
}
