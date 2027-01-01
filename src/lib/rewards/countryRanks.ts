export type CountryRankRow = { id: string; rank: number; invited: number; active: number };
type RankPage = { data: { round?: number; closes?: string; rows?: CountryRankRow[] } | null; error: unknown };

const PAGE = 25;
// Every country in the world fits in eleven pages.
const MAX_PAGES = 11;

export const isKnownCountry = (id: string) => /^[A-Z]{2}$/.test(id) && id !== 'ZZ';

/**
 * People whose country is not known are not a country: they take no place, and the places close up.
 * Countries that are equal in the chosen column are ordered by the other one, and share a place only when both are equal.
 */
export function rankKnownCountries<Row extends CountryRankRow>(rows: Row[], sort: string): Row[] {
  const ahead = (a: Row, b: Row) => sort === 'invited'
    ? b.invited - a.invited || b.active - a.active
    : b.active - a.active || b.invited - a.invited;
  const known = rows.filter((row) => isKnownCountry(row.id));
  return known
    .map((row) => ({ ...row, rank: 1 + known.filter((other) => ahead(other, row) < 0).length }))
    .sort((a, b) => a.rank - b.rank || (a.id < b.id ? -1 : 1));
}

/** Reads the whole country table, because the row that is left out moves every page after it. */
export async function readCountryRanks(read: (page: number) => PromiseLike<RankPage>, sort: string, page: number) {
  const rows: CountryRankRow[] = [];
  let first: RankPage['data'] = null;
  for (let index = 0; index < MAX_PAGES; index += 1) {
    const { data, error } = await read(index);
    if (error || !data?.round || (first && data.round !== first.round)) return null;
    first ??= data;
    const batch = data.rows ?? [];
    rows.push(...batch.slice(0, PAGE));
    if (batch.length <= PAGE) break;
  }
  // One row more than a page tells the table that there is a next one.
  return { ...first, rows: rankKnownCountries(rows, sort).slice(page * PAGE, page * PAGE + PAGE + 1) };
}
