// Token Radar — the radar-2 pricing model (Node 22, standard library only).
//
// Every pre-token protocol is priced from the sealed snapshot itself, never from
// hand-written numbers. The category multiple is the median market-cap / TVL of the
// live-token protocols in the protocol's own category (at least three traded peers,
// otherwise the market-wide median), and the implied value is
//
//   implied = TVL x multiple x growth x maturity x breadth
//
// growth    weekly momentum: 1 + 0.09 * tanh(change_7d / 20). A protocol up 20% in
//           a week earns about +7%; one down 20% loses about 7%. Bounded, so one
//           wild week cannot dominate the board.
// maturity  track record: 1 + 0.125 * (min(age_years, 3) - 1.5). A protocol listed
//           eighteen months ago sits at 1.00; younger ones are discounted for an
//           unproven record, older ones earn a small survival premium, capped at
//           three years.
// breadth   chain spread: 1 + 0.05 * ln(chains / 11) / ln(15). Eleven chains is the
//           reference spread of a well-distributed protocol; a single-chain
//           protocol sits near 0.96 and a ninety-chain one near 1.04.
//
// The board is the 40 watchlist protocols plus the 160 highest-implied pre-token
// protocols below the snapshot floor ($50M TVL). Live-token protocols are set aside
// as comparables: they price the categories, they are never ranked. No protocol
// name is ever special-cased — the same function scores every row, and every
// multiple is computed from the snapshot at run time.
//
// main.ts imports four names from this file: parseSnapshot, buildRadar,
// boardIssue and dataScript. Nothing here touches the filesystem.

/** One protocol exactly as the snapshot records it. */
export interface RawProtocol {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number | null;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** A protocol after normalisation: missing numbers become safe defaults. */
export interface Protocol {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl: number;
  change7d: number;
  mcap: number | null;
  listedAt: string;
  ageYears: number;
}

/** The sealed snapshot: a date, a source line, a floor and the protocols. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

/** One scored row of the board. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl: number;
  change7d: number;
  listedAt: string;
  ageYears: number;
  multiple: number;
  multiplePeers: number;
  multipleFallback: boolean;
  growth: number;
  maturity: number;
  breadth: number;
  implied: number;
  watchlist: boolean;
  early: boolean;
  farm: string[];
}

/** One live-token protocol, kept as a comparable for the dashboard. */
export interface LiveRef {
  slug: string;
  name: string;
  category: string;
  tvl: number;
  mcap: number;
  ratio: number;
}

/** One category's multiple, with how many traded peers priced it. */
export interface CategoryMultiple {
  category: string;
  peers: number;
  multiple: number;
  fallback: boolean;
}

/** Everything the dashboard needs, plus the counts main.ts prints. */
export interface Radar {
  as_of: string;
  source: string;
  floor_usd: number;
  watchlist: string[];
  early_size: number;
  live_size: number;
  multiples: CategoryMultiple[];
  live: LiveRef[];
  rows: BoardRow[];
}

// ---------------------------------------------------------------- constants

/** Traded peers needed before a category prices itself. */
const MIN_PEERS = 3;
/** Rows on the board: the watchlist plus this many early protocols. */
const EARLY_SIZE = 160;
/** A protocol's age stops counting after this many years. */
const MATURITY_CAP_YEARS = 3;
/** The age, in years, at which the maturity factor is exactly 1. */
const MATURITY_REF_YEARS = 1.5;
/** How much a year of age moves the maturity factor. */
const MATURITY_K = 0.125;
/** How much a week's move moves the growth factor. */
const GROWTH_K = 0.09;
/** The weekly move, in percent, at which growth bends. */
const GROWTH_SCALE = 20;
/** How much chain spread moves the breadth factor. */
const BREADTH_K = 0.05;
/** The chain count at which the breadth factor is exactly 1. */
const BREADTH_REF_CHAINS = 11;

// ---------------------------------------------------------------- small helpers

/** The middle value, or the mean of the two middle values, of a sorted copy. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length === 0) return 0;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** A number kept inside [low, high]. */
function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/** Years between a listing date and the snapshot date; 0.5 when unparseable. */
function ageYears(listedAt: string, asOf: string): number {
  const listed = Date.parse(listedAt);
  const at = Date.parse(asOf);
  if (Number.isNaN(listed) || Number.isNaN(at) || at < listed) return 0.5;
  return Math.max(0, (at - listed) / 86_400_000 / 365.25);
}

/** A dollar amount as $557.8M, $12.4K or $842. */
function usd(value: number): string {
  if (value >= 1e9) return `$${(value / 1e9).toFixed(2)}B`;
  if (value >= 1e6) return `$${(value / 1e6).toFixed(1)}M`;
  if (value >= 1e3) return `$${(value / 1e3).toFixed(1)}K`;
  return `$${value.toFixed(0)}`;
}

/** A factor as 1.03x or 0.96x. */
function times(value: number): string {
  return `${value.toFixed(2)}x`;
}

// ---------------------------------------------------------------- parsing

/** A raw protocol row, normalised so every later step can trust its shape. */
function normalise(raw: RawProtocol, asOf: string): Protocol {
  const chains = Array.isArray(raw.chains) ? raw.chains.filter((c) => typeof c === 'string') : [];
  return {
    slug: typeof raw.slug === 'string' ? raw.slug : '',
    name: typeof raw.name === 'string' ? raw.name : '',
    category: typeof raw.category === 'string' && raw.category !== '' ? raw.category : 'Unknown',
    chains,
    tvl: typeof raw.tvl_usd === 'number' && Number.isFinite(raw.tvl_usd) ? Math.max(0, raw.tvl_usd) : 0,
    change7d: typeof raw.change_7d === 'number' && Number.isFinite(raw.change_7d) ? raw.change_7d : 0,
    mcap: typeof raw.mcap_usd === 'number' && Number.isFinite(raw.mcap_usd) ? raw.mcap_usd : null,
    listedAt: typeof raw.listed_at === 'string' ? raw.listed_at : '',
    ageYears: ageYears(typeof raw.listed_at === 'string' ? raw.listed_at : '', asOf),
  };
}

/**
 * Parse the sealed snapshot JSON. Throws a plain Error on anything that is not
 * a snapshot: bad JSON, a missing protocols list, a missing watchlist, or a
 * floor that is not a positive number.
 */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('token radar: the snapshot is not JSON');
  }
  if (typeof raw !== 'object' || raw === null) throw new Error('token radar: the snapshot is not an object');
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.protocols)) throw new Error('token radar: the snapshot has no protocols array');
  if (!Array.isArray(obj.watchlist)) throw new Error('token radar: the snapshot has no watchlist array');
  if (typeof obj.floor_usd !== 'number' || !(obj.floor_usd > 0)) {
    throw new Error('token radar: the snapshot has no positive floor_usd');
  }
  const asOf = typeof obj.as_of === 'string' ? obj.as_of : '';
  const source = typeof obj.source === 'string' ? obj.source : '';
  const watchlist = (obj.watchlist as unknown[]).filter((w): w is string => typeof w === 'string');
  const protocols = (obj.protocols as RawProtocol[]).map((p) => normalise(p, asOf));
  return { as_of: asOf, source, floor_usd: obj.floor_usd, protocols, watchlist };
}

// ---------------------------------------------------------------- multiples

/** A category's multiple: the median mcap/TVL of its traded peers, or the market median. */
interface MultipleBook {
  market: number;
  byCategory: Map<string, { multiple: number; peers: number; fallback: boolean }>;
}

/** Whether the snapshot lists a token for a protocol. The snapshot marks an unknown market cap as null or 0; any other value counts as listed — including the -1 placeholder one protocol carries, which is a presence signal, not a price. A listed protocol still needs a positive TVL to price a category. */
function isLive(p: Protocol): boolean {
  return p.mcap !== null && p.mcap !== 0 && p.tvl > 0;
}

/** Build the multiple book from the live-token protocols in the snapshot. */
function buildMultiples(protocols: Protocol[]): MultipleBook {
  const live = protocols.filter(isLive);
  const market = median(live.map((p) => p.mcap! / p.tvl));
  const byCategory = new Map<string, number[]>();
  for (const p of live) {
    const ratios = byCategory.get(p.category);
    if (ratios === undefined) byCategory.set(p.category, [p.mcap! / p.tvl]);
    else ratios.push(p.mcap! / p.tvl);
  }
  const priced = new Map<string, { multiple: number; peers: number; fallback: boolean }>();
  for (const [category, ratios] of byCategory) {
    if (ratios.length >= MIN_PEERS) {
      priced.set(category, { multiple: median(ratios), peers: ratios.length, fallback: false });
    } else {
      priced.set(category, { multiple: market, peers: ratios.length, fallback: true });
    }
  }
  return { market, byCategory: priced };
}

/** The multiple a protocol is priced at, and how it was reached. */
function multipleFor(book: MultipleBook, category: string): { multiple: number; peers: number; fallback: boolean } {
  const hit = book.byCategory.get(category);
  if (hit !== undefined) return hit;
  return { multiple: book.market, peers: 0, fallback: true };
}

// ---------------------------------------------------------------- scoring

/** The three factors for one protocol, each near 1. */
interface Factors {
  growth: number;
  maturity: number;
  breadth: number;
}

/** Weekly momentum, bounded so one wild week cannot dominate the board. */
function growthFactor(change7d: number): number {
  return 1 + GROWTH_K * Math.tanh(change7d / GROWTH_SCALE);
}

/** Track record: 1.00 at eighteen months, less when younger, more when older. */
function maturityFactor(age: number): number {
  return 1 + MATURITY_K * (Math.min(age, MATURITY_CAP_YEARS) - MATURITY_REF_YEARS);
}

/** Chain spread against the eleven-chain reference. */
function breadthFactor(chainCount: number): number {
  return 1 + (BREADTH_K * Math.log(Math.max(1, chainCount) / BREADTH_REF_CHAINS)) / Math.log(15);
}

/** All three factors at once. */
function factorsOf(p: Protocol): Factors {
  return {
    growth: growthFactor(p.change7d),
    maturity: maturityFactor(p.ageYears),
    breadth: breadthFactor(p.chains.length),
  };
}

/** The implied value of one protocol, with every input that produced it. */
function scoreOne(p: Protocol, book: MultipleBook): Omit<BoardRow, 'rank' | 'watchlist' | 'early' | 'farm'> {
  const priced = multipleFor(book, p.category);
  const f = factorsOf(p);
  const implied = p.tvl * priced.multiple * f.growth * f.maturity * f.breadth;
  return {
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl: p.tvl,
    change7d: p.change7d,
    listedAt: p.listedAt,
    ageYears: p.ageYears,
    multiple: priced.multiple,
    multiplePeers: priced.peers,
    multipleFallback: priced.fallback,
    growth: f.growth,
    maturity: f.maturity,
    breadth: f.breadth,
    implied,
  };
}

// ---------------------------------------------------------------- farm plan

/**
 * Six steps for farming a protocol before — or after — it issues a token. The
 * steps are templates filled from the row itself: its name, its chains, its
 * category, its TVL and its multiple. Nothing here names any one protocol.
 */
function farmPlan(row: Omit<BoardRow, 'rank' | 'watchlist' | 'early' | 'farm'>): string[] {
  const mainChain = row.chains[0] ?? 'its home chain';
  const secondChain = row.chains[1];
  const chainLine =
    row.chains.length > 1
      ? `It runs on ${row.chains.length} chains; activity on ${secondChain} counts as a second footprint.`
      : 'It runs on one chain for now; a second chain, when it ships, is a second footprint.';
  return [
    `Follow ${row.name} — watch its announcements and any points program; a token, if it comes, rewards early attention.`,
    `Use it on ${mainChain} — ${row.category} activity is the behaviour a future distribution would weight.`,
    `Put TVL to work — ${row.name} holds ${usd(row.tvl)} in TVL; depositing into its ${row.category} pools is the direct way to be counted.`,
    `Spread chains — ${chainLine}`,
    `Price the prize — ${row.category} peers trade at ${times(row.multiple)} TVL, so the model implies ${usd(row.implied)}; treat that as a ceiling to test, not a promise.`,
    'Plan the exit — if a token lands, check vesting and sell into strength; never size a farm on the rumour alone.',
  ];
}

// ---------------------------------------------------------------- the board

/**
 * Score the snapshot into the ranked board and the radar the dashboard reads.
 * The board is every watchlist protocol plus the highest-implied pre-token
 * protocols below the floor; live-token protocols are set aside as comparables.
 */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const book = buildMultiples(snapshot.protocols);
  const live = snapshot.protocols.filter(isLive);
  const preToken = snapshot.protocols.filter((p) => p.mcap === null);
  const wanted = new Set(snapshot.watchlist);

  const watchRows: BoardRow[] = [];
  for (const p of preToken) {
    if (!wanted.has(p.slug)) continue;
    const scored = scoreOne(p, book);
    watchRows.push({ ...scored, rank: 0, watchlist: true, early: p.tvl < snapshot.floor_usd, farm: farmPlan(scored) });
  }

  const earlyPool = preToken
    .filter((p) => !wanted.has(p.slug) && p.tvl < snapshot.floor_usd)
    .map((p) => scoreOne(p, book))
    .sort((a, b) => b.implied - a.implied)
    .slice(0, EARLY_SIZE);
  const earlyRows: BoardRow[] = earlyPool.map((scored) => ({
    ...scored,
    rank: 0,
    watchlist: false,
    early: true,
    farm: farmPlan(scored),
  }));

  const board = [...watchRows, ...earlyRows].sort((a, b) => b.implied - a.implied);
  board.forEach((row, i) => {
    row.rank = i + 1;
  });

  const multiples: CategoryMultiple[] = [...book.byCategory.entries()]
    .map(([category, priced]) => ({ category, peers: priced.peers, multiple: priced.multiple, fallback: priced.fallback }))
    .sort((a, b) => b.multiple - a.multiple);
  const liveRefs: LiveRef[] = live
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, tvl: p.tvl, mcap: p.mcap!, ratio: p.mcap! / p.tvl }))
    .sort((a, b) => b.mcap - a.mcap);

  const radar: Radar = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    watchlist: snapshot.watchlist,
    early_size: EARLY_SIZE,
    live_size: live.length,
    multiples,
    live: liveRefs,
    rows: board,
  };
  return { board, radar };
}

// ---------------------------------------------------------------- the gate

/**
 * Refuse a board that cannot be handed in: the wrong size, a watchlist
 * protocol missing, a row that is not a finite positive value, or a farm plan
 * that is not six steps. Returns null when the board is fine.
 */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length !== snapshot.watchlist.length + EARLY_SIZE) {
    return `the board holds ${board.length} rows, not ${snapshot.watchlist.length + EARLY_SIZE}`;
  }
  const seen = new Set(board.map((r) => r.slug));
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `the board is missing watchlist protocol ${slug}`;
  }
  const ranks = new Set<number>();
  for (const row of board) {
    if (!Number.isFinite(row.implied) || row.implied <= 0) return `row ${row.slug} has no positive implied value`;
    if (!Number.isFinite(row.tvl) || row.tvl <= 0) return `row ${row.slug} has no positive TVL`;
    if (row.farm.length !== 6) return `row ${row.slug} has ${row.farm.length} farm steps, not 6`;
    if (ranks.has(row.rank)) return `rank ${row.rank} appears twice`;
    ranks.add(row.rank);
  }
  for (let rank = 1; rank <= board.length; rank++) {
    if (!ranks.has(rank)) return `rank ${rank} is missing`;
  }
  return null;
}

// ---------------------------------------------------------------- data.js

/**
 * The dashboard's data as a script: one global, `window.TOKEN_RADAR`, holding
 * the radar object. The dashboard reads it and renders the board, the
 * watchlist, the multiples and the live comparables from it.
 */
export function dataScript(radar: Radar): string {
  return `window.TOKEN_RADAR = ${JSON.stringify(radar)};\n`;
}
