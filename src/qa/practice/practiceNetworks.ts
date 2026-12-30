export const PRACTICE_WALLET = '0x' + '1'.repeat(40);

/** [takes part in this round, people below them in the same form] */
type Person = [boolean, Person[]];

const team = (active: number, resting: number): Person[] => [
  ...Array.from({length: active}, (): Person => [true, []]),
  ...Array.from({length: resting}, (): Person => [false, []]),
];

const digit = (value: string) => '0x' + value.repeat(40);

/** Three sizes to look at: one's own, the first of the leaderboard and somebody who has just started. */
const NETWORKS: Record<string, Person[]> = {
  [PRACTICE_WALLET.toLowerCase()]: [[true, team(2, 1)], [true, team(1, 1)], [false, []]],
  [digit('2')]: [[true, team(7, 2)], [true, team(4, 2)], [false, team(1, 2)], [true, team(4, 1)], [true, team(2, 0)], [false, []],
    [true, team(3, 1)], [true, team(1, 0)]],
  [digit('3')]: [[true, team(3, 2)], [true, team(2, 0)], [false, team(0, 1)], [true, []]],
  [digit('4')]: [[true, []]],
};

/** One's own network before and right after the first invitation. */
export function setPracticeSize(size: number | null) {
  if (size !== null) NETWORKS[PRACTICE_WALLET.toLowerCase()] = team(size, 0);
}

const count = (people: Person[]): number => people.reduce((sum, [, below]) => sum + 1 + count(below), 0);

const walletBelow = (parent: string, index: number) => {
  // Readable, steady and different for everybody: the place in the network, repeated.
  const seed = [...parent].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) >>> 0, 7 + index);
  return '0x' + (seed.toString(16).padStart(8, '0')).repeat(5);
};

function find(root: string, focus: string): {people: Person[]; path: string[]} {
  const search = (wallet: string, people: Person[], path: string[]): {people: Person[]; path: string[]} | null => {
    if (wallet === focus) return {people, path};
    for (const [index, [, below]] of people.entries()) {
      const next = walletBelow(wallet, index);
      const found = search(next, below, [...path, next]);
      if (found) return found;
    }
    return null;
  };
  const people = NETWORKS[root] ?? [];
  return search(root, people, [root]) ?? {people, path: [root]};
}

export function practiceNetwork(rootWallet: string, focusWallet: string) {
  const root = rootWallet.toLowerCase();
  const {people, path} = find(root, focusWallet.toLowerCase());
  const focus = path[path.length - 1];
  return {
    rootWallet: root, focusWallet: focus, focusDepth: path.length - 1, invitedBy: path[path.length - 2] ?? null, breadcrumb: path,
    summary: {network: count(people), direct: people.length, qualified: people.filter(([live]) => live).length, depth: 2},
    children: people.map(([live, below], index) => ({
      wallet: walletBelow(focus, index), status: 'REWARDED', joinedAt: '2026-12-0' + (index + 1) + 'T00:00:00Z',
      network: count(below), direct: below.length, qualified: 1, depth: 1, live, friendsLive: below.filter(([active]) => active).length,
    })),
  };
}

export function practiceLevels(wallet: string) {
  const people = NETWORKS[wallet.toLowerCase()] ?? [];
  const below = people.flatMap(([, next]) => next);
  return [people, below, [], [], []].map((level, index) => ({
    depth: index + 1, total: level.length, active: level.filter(([live]) => live).length,
  }));
}
