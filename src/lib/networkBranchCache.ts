export const BRANCH_FRESH_MS = 60_000;
export const SLOT_FRESH_MS = 300_000;

type Stamp = { key: string; generation: number; sequence: number };
type Entry<T> = { data: T; at: number; slotsAt: number };

/** Cached branch reads are ordered independently of the screen's navigation. */
export class NetworkBranchCache<T extends object> {
  private entries = new Map<string, Entry<T>>();
  private latest = new Map<string, number>();
  private stamps = new WeakMap<T, Stamp>();
  private generation = 0;
  private sequence = 0;

  private now: () => number;
  constructor(now = Date.now) { this.now = now; }

  clear() {
    this.entries.clear();
    this.latest.clear();
    this.generation++;
  }
  get(key: string) { return this.entries.get(key)?.data; }
  has(key: string) { return this.entries.has(key); }
  forEach(visit: (data: T) => void) { this.entries.forEach(entry => visit(entry.data)); }
  delete(key: string) { this.entries.delete(key); this.latest.delete(key); }
  stale(key: string) {
    const entry = this.entries.get(key);
    return !entry || this.now() - entry.at >= BRANCH_FRESH_MS;
  }
  slotsFresh(key: string) {
    const entry = this.entries.get(key);
    return !!entry && this.now() - entry.slotsAt <= SLOT_FRESH_MS;
  }
  begin(key: string): Stamp {
    const stamp = { key, generation: this.generation, sequence: ++this.sequence };
    this.latest.set(key, stamp.sequence);
    return stamp;
  }
  current(stamp: Stamp) {
    return stamp.generation === this.generation && this.latest.get(stamp.key) === stamp.sequence;
  }
  async read(key: string, fetch: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const stamp = this.begin(key);
    const current = () => this.current(stamp) && !signal?.aborted;
    try {
      const data = await fetch();
      if (!current()) throw new DOMException('Superseded read', 'SupersededBranchRead');
      this.stamps.set(data, stamp);
      return data;
    } catch (error) {
      if (!current()) throw new DOMException('Superseded read', 'SupersededBranchRead');
      throw error;
    }
  }
  put(key: string, data: T, next: T, slotsKnown: boolean) {
    const stamp = this.stamps.get(data);
    if (!stamp || stamp.key !== key || !this.current(stamp)) return false;
    this.entries.set(key, {
      data: next, at: this.now(),
      slotsAt: slotsKnown ? this.now() : this.entries.get(key)?.slotsAt ?? -Infinity,
    });
    return true;
  }
}
