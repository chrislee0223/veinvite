/**
 * The last confirmed name and profile picture of a wallet, kept on this device between visits.
 *
 * Looking them up takes several chain calls one after another, so a returning visitor first sees what was
 * confirmed last time while the same lookup runs again behind it. This is display only: the lookup still
 * decides, and it replaces or removes what is kept here.
 */
const KEY = 'veinvite_known_identity_v1';
const KEEP_MS = 30 * 24 * 60 * 60_000;
const MAX_WALLETS = 200;
const MAX_PICTURES = 40;
const MAX_PICTURE_CHARS = 24_000;
const PICTURE_PIXELS = 128;

type Known = { name: string; picture?: string; at: number };
type KnownMap = Record<string, Known>;

let kept: KnownMap | null = null;

const walletKey = (address: string) => address.trim().toLowerCase();

function load(): KnownMap {
  if (kept) return kept;
  if (typeof window === 'undefined') return {};
  const found: KnownMap = {};
  try {
    const stored = JSON.parse(window.localStorage.getItem(KEY) ?? '{}') as Record<string, Partial<Known> | null>;
    const now = Date.now();
    for (const [wallet, entry] of Object.entries(stored)) {
      if (!entry || typeof entry.name !== 'string' || !entry.name || typeof entry.at !== 'number') continue;
      if (entry.at > now || now - entry.at > KEEP_MS) continue;
      const picture = typeof entry.picture === 'string' && entry.picture.startsWith('data:image/')
        ? entry.picture : undefined;
      found[wallet] = { name: entry.name, at: entry.at, ...(picture ? { picture } : {}) };
    }
  } catch {
    // Unreadable or blocked storage only means that nothing is known yet.
  }
  kept = found;
  return kept;
}

function save(map: KnownMap): void {
  let pictures = 0;
  kept = Object.fromEntries(
    Object.entries(map)
      .sort(([, left], [, right]) => right.at - left.at)
      .slice(0, MAX_WALLETS)
      .map(([wallet, entry]) => {
        if (!entry.picture || ++pictures <= MAX_PICTURES) return [wallet, entry];
        return [wallet, { name: entry.name, at: entry.at }];
      }),
  );
  try {
    window.localStorage.setItem(KEY, JSON.stringify(kept));
  } catch {
    // A full or blocked storage keeps the names for this visit only.
  }
}

export function readKnownName(address: string): string | null {
  return load()[walletKey(address)]?.name ?? null;
}

export function readKnownPicture(address: string): string | null {
  return load()[walletKey(address)]?.picture ?? null;
}

/** A confirmed name. Null means that the wallet has none (any more), so its picture goes too. */
export function rememberKnownName(address: string, name: string | null): void {
  if (typeof window === 'undefined') return;
  const key = walletKey(address);
  const map = { ...load() };
  if (name) {
    map[key] = { ...(map[key]?.name === name ? map[key] : {}), name, at: Date.now() };
  } else if (map[key]) {
    delete map[key];
  } else {
    return;
  }
  save(map);
}

/** Keeps a small copy of a loaded profile picture, or forgets it when there is none. */
export function rememberKnownPicture(address: string, image: HTMLImageElement | null): void {
  if (typeof window === 'undefined') return;
  const key = walletKey(address);
  const entry = load()[key];
  if (!entry || (!image && !entry.picture)) return;
  const picture = image ? smallCopy(image) : null;
  save({
    ...load(),
    [key]: { name: entry.name, at: entry.at, ...(picture ? { picture } : {}) },
  });
}

function smallCopy(image: HTMLImageElement): string | null {
  try {
    const longest = Math.max(image.naturalWidth, image.naturalHeight);
    if (!longest) return null;
    const scale = Math.min(1, PICTURE_PIXELS / longest);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    // Browsers that cannot write WebP answer with PNG. Too large a copy is not worth keeping.
    const copy = canvas.toDataURL('image/webp', 0.85);
    return copy.startsWith('data:image/') && copy.length <= MAX_PICTURE_CHARS ? copy : null;
  } catch {
    // A picture from another site may not be copied. It is then looked up again next time.
    return null;
  }
}
