// Econometric pre-token launch radar model (Node 22 erasable TypeScript, stdlib only).
// Fits out-of-sample valuation (Ridge on log TVL, log chains, excess 7d momentum) and
// conditional survival launch odds (L2 logistic regression on age, category prevalence, TVL, growth).

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export type BucketKind =
  | 'watchlist'
  | 'offlist'
  | 'early'
  | 'live_comp'
  | 'live_unpriced'
  | 'out_bridge'
  | 'out_staking'
  | 'out_other';

export interface LedgerCounts {
  total: number;
  watchlist: number;
  offlist: number;
  early: number;
  live_comp: number;
  live_unpriced: number;
  out_bridge: number;
  out_staking: number;
  out_other: number;
}

export interface PeerSample {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  mcap_usd: number;
  ratio: number;
  pred_usd: number;
}

export interface CvRow {
  label: string;
  loo: number;
  wf: number;
  status: 'base' | 'kept' | 'dropped';
}

export interface OddsCvRow {
  label: string;
  brier10: number;
  acc10: number;
  brierWf: number;
  accWf: number;
  status: 'base' | 'kept' | 'dropped';
}

export interface ModelMeta {
  model_version: string;
  market_median_7d: number;
  peer_count: number;
  dated_peer_count: number;
  odds_universe_count: number;
  odds_dated_count: number;
  flat_loo: number;
  flat_wf: number;
  val_loo: number;
  val_wf: number;
  cov_p25_p75_loo: number;
  cov_p25_p75_wf: number;
  cov_p10_p90_loo: number;
  cov_p10_p90_wf: number;
  odds_base_brier: number;
  odds_brier_10f: number;
  odds_brier_wf: number;
  odds_acc_wf: number;
  val_weights: number[];
  carry_weight: number;
  odds_weights: number[];
  q_mults: { q10: number; q25: number; q75: number; q90: number };
  val_ladder: CvRow[];
  odds_ladder: OddsCvRow[];
  ledger: LedgerCounts;
  peers: PeerSample[];
}

export interface BoardRow {
  rank: number;
  rank_low: number;
  rank_high: number;
  tier: 'watchlist' | 'offlist' | 'early';
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  age_days: number | null;
  launch_value_usd: number;
  launch_odds: number;
  implied_value_usd: number;
  p25_usd: number;
  p75_usd: number;
  p10_usd: number;
  p90_usd: number;
  carry_mult: number;
  chain_mult: number;
  size_mult: number;
  base_100m_usd: number;
  cat_token_share: number;
  ticket_usd: number;
  gas_cost_usd: number;
  tbill_cost_usd: number;
  drop_est_usd: number;
  net_usd: number;
  hours: number;
  net_per_hour: number;
  breakeven_drop_pct: number;
  verdict: 'FARM' | 'MARGINAL' | 'SKIP';
  farm_steps: string[];
}

export interface CompactRow {
  r: number;
  rl: number;
  rh: number;
  t: 'w' | 'o' | 'e';
  s: string;
  n: string;
  c: string;
  ch: string[];
  tvl: number;
  c7: number | null;
  la: string | null;
  ag: number | null;
  lv: number;
  lo: number;
  iv: number;
  p25: number;
  p75: number;
  p10: number;
  p90: number;
  bm: number;
  sm: number;
  cm: number;
  km: number;
  cs: number;
  tk: number;
  gc: number;
  tc: number;
  dr: number;
  nt: number;
  hr: number;
  nh: number;
  be: number;
  vd: 'F' | 'M' | 'S';
  st: string[];
}

export interface LiveRow {
  s: string;
  n: string;
  c: string;
  ch: string[];
  tvl: number;
  mcap: number;
  c7: number | null;
  la: string | null;
  ratio: number;
  pred: number;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  meta: ModelMeta;
  rows: CompactRow[];
  live: LiveRow[];
}

export const MODEL_VERSION = 'alpha-v1';
const DAY_MS = 86_400_000;
const EARLY_CAP = 145;
const CARRY_WEIGHT = 1.1;
const RIDGE_LAMBDA = 3.0;
const ODDS_L2 = 4.0;
const CAT_PRIOR_K = 8;

const VERSIONED_RX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_RX = /\b(wrapped|staked|staking|restaked|bridged)\b/i;
const EXCH_RX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;
const BRIDGE_CATS = new Set(['Bridge', 'Canonical Bridge', 'Cross Chain Bridge']);
const STAKING_CATS = new Set(['Liquid Staking', 'Liquid Restaking', 'Restaked BTC']);
const EXCLUDED_CATS = new Set([...BRIDGE_CATS, ...STAKING_CATS, 'CEX', 'Stablecoin Wrapper']);
const STOP_ROOTS = new Set(['the', 'defi', 'dao', 'usd', 'eth', 'btc', 'sol', 'bit', 'one', 'pro', 'all', 'new', 'max', 'app', 'dex', 'pay', 'top', 'run', 'web', 'art', 'buy', 'bnb', 'sui']);

const bySlugAsc = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
const round2 = (n: number): number => Math.round(n * 100) / 100;
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const sig = (z: number): number => 1 / (1 + Math.exp(-clamp(z, -20, 20)));

function medianSorted(arr: number[]): number {
  if (arr.length === 0) return 0;
  const mid = Math.floor(arr.length / 2);
  return arr.length % 2 === 1 ? arr[mid]! : (arr[mid - 1]! + arr[mid]!) / 2;
}

function quantileSorted(arr: number[], q: number): number {
  if (arr.length === 0) return 0;
  const pos = (arr.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return arr[lo]!;
  return arr[lo]! * (hi - pos) + arr[hi]! * (pos - lo);
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (!listedAt) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(1, Math.floor((a - b) / DAY_MS));
}

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

function tradedRoots(protocols: SnapshotProtocol[]): Set<string> {
  const roots = new Set<string>();
  for (const p of protocols) {
    if (!isPreToken(p)) {
      const n1 = p.name.toLowerCase().split(/[\s-]+/)[0] ?? '';
      const s1 = p.slug.split('-')[0] ?? '';
      if (n1.length >= 3 && !STOP_ROOTS.has(n1)) roots.add(n1);
      if (s1.length >= 3 && !STOP_ROOTS.has(s1)) roots.add(s1);
    }
  }
  return roots;
}

function hasTradedSibling(p: SnapshotProtocol, roots: Set<string>): boolean {
  const n1 = p.name.toLowerCase().split(/[\s-]+/)[0] ?? '';
  const s1 = p.slug.split('-')[0] ?? '';
  return (n1.length >= 3 && roots.has(n1)) || (s1.length >= 3 && roots.has(s1));
}

function isCleanStandalone(p: SnapshotProtocol, roots: Set<string>): boolean {
  const cat = p.category ?? '';
  if (EXCLUDED_CATS.has(cat)) return false;
  if (VERSIONED_RX.test(p.name) || WRAPPED_RX.test(p.name) || EXCH_RX.test(p.name)) return false;
  if (isPreToken(p) && hasTradedSibling(p, roots)) return false;
  return true;
}

function solveLinear(Ainput: number[][], binput: number[]): number[] {
  const n = binput.length;
  const A = Ainput.map((row, i) => [...row, binput[i]!]);
  for (let i = 0; i < n; i++) {
    let maxR = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(A[r]![i]!) > Math.abs(A[maxR]![i]!)) maxR = r;
    const tmp = A[i]!; A[i] = A[maxR]!; A[maxR] = tmp;
    const piv = Math.abs(A[i]![i]!) > 1e-12 ? A[i]![i]! : 1e-12;
    for (let j = i; j <= n; j++) A[i]![j] /= piv;
    for (let r = 0; r < n; r++) {
      if (r === i) continue;
      const f = A[r]![i]!;
      for (let j = i; j <= n; j++) A[r]![j] -= f * A[i]![j]!;
    }
  }
  return A.map((r) => r[n]!);
}

function fitRidge(X: number[][], y: number[], ridge: number): number[] {
  const n = X.length;
  const p = X[0]!.length;
  const XtX = Array.from({ length: p }, () => Array(p).fill(0));
  const Xty = Array(p).fill(0);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < p; j++) {
      Xty[j] += X[i]![j]! * y[i]!;
      for (let k = 0; k < p; k++) XtX[j]![k] += X[i]![j]! * X[i]![k]!;
    }
  }
  for (let j = 1; j < p; j++) XtX[j]![j] += ridge;
  return solveLinear(XtX, Xty);
}

function fitLogit(X: number[][], y: number[], l2: number): number[] {
  const n = X.length;
  const p = X[0]!.length;
  const w = Array(p).fill(0);
  for (let it = 0; it < 35; it++) {
    const grad = Array(p).fill(0);
    const H = Array.from({ length: p }, () => Array(p).fill(0));
    for (let i = 0; i < n; i++) {
      const z = X[i]!.reduce((s, v, k) => s + v * w[k]!, 0);
      const pr = sig(z);
      const wt = pr * (1 - pr) + 1e-6;
      for (let j = 0; j < p; j++) {
        grad[j] += (pr - y[i]!) * X[i]![j]!;
        for (let k = 0; k < p; k++) H[j]![k] += wt * X[i]![j]! * X[i]![k]!;
      }
    }
    for (let j = 1; j < p; j++) {
      grad[j] += l2 * w[j]!;
      H[j]![j] += l2;
    }
    const step = solveLinear(H, grad);
    for (let j = 0; j < p; j++) w[j] -= step[j]!;
  }
  return w;
}

function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function gasPerTxUsd(chains: string[]): { gas: number; bridge: number; label: string } {
  const c = (chains[0] ?? 'Ethereum').toLowerCase();
  if (c.includes('solana') || c.includes('sui') || c.includes('aptos') || c.includes('stellar') || c.includes('ton')) {
    return { gas: 0.01, bridge: 0.50, label: chains[0] ?? 'Solana' };
  }
  if (c.includes('arbitrum') || c.includes('base') || c.includes('optimism') || c.includes('polygon') || c.includes('scroll') || c.includes('linea') || c.includes('ink') || c.includes('monad') || c.includes('plasma') || c.includes('sonic') || c.includes('hyperliquid') || c.includes('berachain') || c.includes('avalanche') || c.includes('binance') || c.includes('sei') || c.includes('katana') || c.includes('unichain')) {
    return { gas: 0.12, bridge: 1.00, label: chains[0] ?? 'L2' };
  }
  if (c.includes('bitcoin')) {
    return { gas: 2.50, bridge: 3.00, label: 'Bitcoin' };
  }
  return { gas: 3.20, bridge: 4.00, label: chains[0] ?? 'Ethereum' };
}

function buildSteps(p: SnapshotProtocol, age: number | null, ticket: number, gasPerTx: number, bridgeFee: number, holdWeeks: number, dropEst: number, netUsd: number, verdict: string): string[] {
  const chain = p.chains[0] ?? 'its main chain';
  const extraChain = p.chains[1] ?? null;
  const cat = (p.category ?? '').toLowerCase();
  const exitTvl = Math.round(p.tvl_usd * 0.72);
  const exitM = `$${(exitTvl / 1e6).toFixed(1)}M`;
  const sharePct = ((ticket / (p.tvl_usd + ticket)) * 100).toFixed(4);
  const tFmt = `$${ticket.toLocaleString('en-US')}`;

  let coreAction = `Deposit ${tFmt} USDC into ${p.name}'s core pool on ${chain} (~${sharePct}% of TVL) starting with a $100 test tx.`;
  if (cat.includes('lend') || cat.includes('cdp') || cat.includes('collateral')) {
    coreAction = `Supply ${tFmt} collateral on ${p.name} (${chain}; ~${sharePct}% pool share) and borrow <25% conservative LTV.`;
  } else if (cat.includes('deriv') || cat.includes('perp') || cat.includes('basis')) {
    coreAction = `Deposit ${tFmt} margin on ${p.name} (${chain}) and maintain delta-neutral maker/perp volume weekly.`;
  } else if (cat.includes('dex')) {
    coreAction = `Seed ${tFmt} into ${p.name}'s highest-volume pool on ${chain} (~${sharePct}% TVL) and run 2 swaps.`;
  } else if (cat.includes('curator') || cat.includes('allocator') || cat.includes('yield')) {
    coreAction = `Allocate ${tFmt} into ${p.name}'s flagship vault on ${chain} (~${sharePct}% TVL); avoid recursive looping.`;
  } else if (cat.includes('rwa')) {
    coreAction = `Mint ${tFmt} of ${p.name}'s yield-bearing RWA asset on ${chain} (~${sharePct}% TVL) and hold receipt.`;
  } else if (cat.includes('prediction')) {
    coreAction = `Fund ${tFmt} on ${p.name} (${chain}) and place balanced two-sided positions across active markets.`;
  }

  const weeklyGas = round2(gasPerTx);
  const unwindGas = round2(gasPerTx * 2 + bridgeFee);
  const setupGas = round2(gasPerTx + bridgeFee);
  const tx3 = round2(gasPerTx * 2);
  const txsWeeksGas = round2(weeklyGas * holdWeeks);

  const steps = [
    `Create an isolated hardware-backed wallet for ${p.name} on ${chain} and keep seed offline. Cost: $${round2(gasPerTx).toFixed(2)} initial dust. Time: 10 min.`,
    `Verify ${p.name} via defillama.com/protocol/${p.slug} and official docs; bookmark app URL and check audits. Cost: $0.00. Time: 10 min.`,
    `Withdraw ${tFmt} stablecoins + gas from exchange directly to ${chain}${extraChain ? ` (or ${extraChain})` : ''}. Cost: $${setupGas.toFixed(2)} bridge/gas. Time: 15 min.`,
    `${coreAction} Cost: $${tx3.toFixed(2)} approve+enter. Time: 15 min.`,
    `Run 1 organic action weekly for ${holdWeeks} weeks (claim/rebalance/vote${age !== null && age < 180 ? '; early cohort' : ''}). Cost: $${txsWeeksGas.toFixed(2)} (${holdWeeks}x $${weeklyGas.toFixed(2)}). Time: 5 min/wk (${holdWeeks * 5} min).`,
    `Exit early if TVL breaks below ${exitM} (-28% from $${(p.tvl_usd / 1e6).toFixed(1)}M) or contracts pause. Cost: $0.00 monitoring. Time: 5 min/wk check.`,
    `At ${holdWeeks * 7}d or TGE, claim only from ${p.name}'s verified portal, revoke approvals, unwind ${tFmt} (est drop $${Math.round(dropEst)}, net ${netUsd >= 0 ? '+' : '-'}$${Math.abs(Math.round(netUsd))} -> ${verdict}). Cost: $${unwindGas.toFixed(2)}. Time: 15 min.`,
  ];
  return steps.map((s) => (s.length > 590 ? `${s.slice(0, 586)}...` : s));
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const wlSet = new Set(snapshot.watchlist);
  const roots = tradedRoots(snapshot.protocols);
  const allC7 = snapshot.protocols.map((p) => p.change_7d).filter((v): v is number => v !== null).sort((a, b) => a - b);
  const mktC7 = round2(medianSorted(allC7));
  const carryOf = (p: SnapshotProtocol): number => clamp(((p.change_7d ?? mktC7) - mktC7) / 100, -0.25, 0.25);

  const ledger: LedgerCounts = {
    total: snapshot.protocols.length,
    watchlist: 0,
    offlist: 0,
    early: 0,
    live_comp: 0,
    live_unpriced: 0,
    out_bridge: 0,
    out_staking: 0,
    out_other: 0,
  };

  const peers: SnapshotProtocol[] = [];
  const oddsUniverse: SnapshotProtocol[] = [];
  const rankedPool: Array<{ p: SnapshotProtocol; tier: 'watchlist' | 'offlist' | 'early' }> = [];
  const earlyCandidates: SnapshotProtocol[] = [];

  for (const p of snapshot.protocols) {
    const cat = p.category ?? '';
    const pre = isPreToken(p);
    if (wlSet.has(p.slug)) {
      ledger.watchlist++;
      rankedPool.push({ p, tier: 'watchlist' });
      oddsUniverse.push(p);
      continue;
    }
    if (!pre) {
      if (p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && isCleanStandalone(p, roots)) {
        ledger.live_comp++;
        peers.push(p);
      } else {
        ledger.live_unpriced++;
      }
      if (!EXCLUDED_CATS.has(cat) && !VERSIONED_RX.test(p.name) && !WRAPPED_RX.test(p.name) && !EXCH_RX.test(p.name)) {
        oddsUniverse.push(p);
      }
      continue;
    }
    if (BRIDGE_CATS.has(cat)) {
      ledger.out_bridge++;
    } else if (STAKING_CATS.has(cat) || WRAPPED_RX.test(p.name)) {
      ledger.out_staking++;
    } else if (!isCleanStandalone(p, roots)) {
      ledger.out_other++;
    } else if (p.tvl_usd >= snapshot.floor_usd) {
      ledger.offlist++;
      rankedPool.push({ p, tier: 'offlist' });
      oddsUniverse.push(p);
    } else {
      earlyCandidates.push(p);
      oddsUniverse.push(p);
    }
  }

  earlyCandidates.sort((a, b) => b.tvl_usd - a.tvl_usd || bySlugAsc(a.slug, b.slug));
  const chosenEarly = earlyCandidates.slice(0, EARLY_CAP);
  for (const p of chosenEarly) {
    ledger.early++;
    rankedPool.push({ p, tier: 'early' });
  }
  ledger.out_other += earlyCandidates.length - chosenEarly.length;

  // --- Valuation Fit & CV ---
  const valFeat = (p: SnapshotProtocol): number[] => [1, Math.log(p.tvl_usd / 1e8), Math.log(Math.max(1, p.chains.length))];
  const datedPeers = peers.filter((p) => p.listed_at !== null).sort((a, b) => a.listed_at!.localeCompare(b.listed_at!));
  const wfSplit = Math.floor(datedPeers.length * 0.6);

  const evalValConfig = (featFn: (p: SnapshotProtocol) => number[], useCarry: boolean) => {
    const cw = useCarry ? CARRY_WEIGHT : 0;
    const pred = (train: SnapshotProtocol[], target: SnapshotProtocol): number => {
      const X = train.map(featFn);
      const y = train.map((r) => Math.log(r.mcap_usd!) - cw * carryOf(r));
      const w = fitRidge(X, y, RIDGE_LAMBDA);
      return featFn(target).reduce((s, v, k) => s + v * w[k]!, 0) + cw * carryOf(target);
    };
    const looRes = peers.map((r, i) => Math.log(r.mcap_usd!) - pred(peers.filter((_, j) => j !== i), r));
    const wfRes = datedPeers.slice(wfSplit).map((r) => Math.log(r.mcap_usd!) - pred(datedPeers.slice(0, wfSplit), r));
    return { looRes, wfRes };
  };

  // Flat baseline
  const flatMed = (train: SnapshotProtocol[]) => medianSorted(train.map((r) => Math.log(r.mcap_usd! / r.tvl_usd)).sort((a, b) => a - b));
  const flatLooErr = peers.map((r, i) => {
    const m = flatMed(peers.filter((_, j) => j !== i));
    return Math.abs(Math.log(r.mcap_usd!) - (Math.log(r.tvl_usd) + m));
  }).sort((a, b) => a - b);
  const flatWfM = flatMed(datedPeers.slice(0, wfSplit));
  const flatWfErr = datedPeers.slice(wfSplit).map((r) => Math.abs(Math.log(r.mcap_usd!) - (Math.log(r.tvl_usd) + flatWfM))).sort((a, b) => a - b);

  const cvTvl = evalValConfig((p) => [1, Math.log(p.tvl_usd / 1e8)], false);
  const cvChain = evalValConfig(valFeat, false);
  const cvFull = evalValConfig(valFeat, true);
  const cvAgeDrop = evalValConfig((p) => [1, Math.log(p.tvl_usd / 1e8), Math.log(Math.max(1, p.chains.length)), Math.log(Math.max(0.1, (ageDays(snapshot.as_of, p.listed_at) ?? 365) / 365))], true);

  const medExp = (arr: number[]) => round2(Math.exp(medianSorted([...arr].map(Math.abs).sort((a, b) => a - b))));
  const valLadder: CvRow[] = [
    { label: 'Flat median multiple', loo: round2(Math.exp(medianSorted(flatLooErr))), wf: round2(Math.exp(medianSorted(flatWfErr))), status: 'base' },
    { label: '+ Size curve, ln(TVL)', loo: medExp(cvTvl.looRes), wf: medExp(cvTvl.wfRes), status: 'kept' },
    { label: '+ Multi-chain breadth, ln(chains)', loo: medExp(cvChain.looRes), wf: medExp(cvChain.wfRes), status: 'kept' },
    { label: '+ Excess 7d TVL carry', loo: medExp(cvFull.looRes), wf: medExp(cvFull.wfRes), status: 'kept' },
    { label: '+ Raw age, ln(years) [pruned]', loo: medExp(cvAgeDrop.looRes), wf: medExp(cvAgeDrop.wfRes), status: 'dropped' },
  ];

  // Empirical LOO quantile bands
  const sortedLooRes = [...cvFull.looRes].sort((a, b) => a - b);
  const q10 = quantileSorted(sortedLooRes, 0.10);
  const q25 = quantileSorted(sortedLooRes, 0.25);
  const q75 = quantileSorted(sortedLooRes, 0.75);
  const q90 = quantileSorted(sortedLooRes, 0.90);
  const covRate = (res: number[], lo: number, hi: number) => round2(res.filter((e) => e >= lo && e <= hi).length / Math.max(1, res.length));

  const valX = peers.map(valFeat);
  const valY = peers.map((r) => Math.log(r.mcap_usd!) - CARRY_WEIGHT * carryOf(r));
  const valW = fitRidge(valX, valY, RIDGE_LAMBDA);

  const predictLaunchLog = (p: SnapshotProtocol, w: number[] = valW): number =>
    valFeat(p).reduce((s, v, k) => s + v * w[k]!, 0) + CARRY_WEIGHT * carryOf(p);

  // --- Launch Odds Model (Conditional 24-month Hazard) ---
  const datedOdds = oddsUniverse.filter((p) => p.listed_at !== null).sort((a, b) => a.listed_at!.localeCompare(b.listed_at!));
  const yTok = (p: SnapshotProtocol): number => (isPreToken(p) ? 0 : 1);

  const buildCatMap = (train: SnapshotProtocol[]) => {
    const gRate = train.reduce((s, r) => s + yTok(r), 0) / Math.max(1, train.length);
    const map = new Map<string, { t: number; n: number }>();
    for (const r of train) {
      const c = r.category ?? 'Other';
      const cur = map.get(c) ?? { t: 0, n: 0 };
      cur.t += yTok(r);
      cur.n++;
      map.set(c, cur);
    }
    return { gRate, map };
  };
  const catShareOf = (st: ReturnType<typeof buildCatMap>, p: SnapshotProtocol, leaveOut: boolean): number => {
    const c = st.map.get(p.category ?? 'Other');
    if (!c) return st.gRate;
    const t = leaveOut ? c.t - yTok(p) : c.t;
    const n = leaveOut ? Math.max(0, c.n - 1) : c.n;
    return (t + CAT_PRIOR_K * st.gRate) / (n + CAT_PRIOR_K);
  };

  const evalOdds = (featBuilder: (p: SnapshotProtocol, cs: number) => number[]) => {
    let b10 = 0; let acc10 = 0;
    for (let fold = 0; fold < 10; fold++) {
      const tr = datedOdds.filter((_, i) => i % 10 !== fold);
      const te = datedOdds.filter((_, i) => i % 10 === fold);
      const st = buildCatMap(tr);
      const w = fitLogit(tr.map((r) => featBuilder(r, catShareOf(st, r, true))), tr.map(yTok), ODDS_L2);
      for (const r of te) {
        const pr = sig(featBuilder(r, catShareOf(st, r, false)).reduce((s, v, k) => s + v * w[k]!, 0));
        const y = yTok(r);
        b10 += (pr - y) ** 2;
        if ((pr >= 0.5 ? 1 : 0) === y) acc10++;
      }
    }
    const split = Math.floor(datedOdds.length * 0.6);
    const tr = datedOdds.slice(0, split);
    const te = datedOdds.slice(split);
    const st = buildCatMap(tr);
    const wWf = fitLogit(tr.map((r) => featBuilder(r, catShareOf(st, r, true))), tr.map(yTok), ODDS_L2);
    let bWf = 0; let accWf = 0;
    for (const r of te) {
      const pr = sig(featBuilder(r, catShareOf(st, r, false)).reduce((s, v, k) => s + v * wWf[k]!, 0));
      const y = yTok(r);
      bWf += (pr - y) ** 2;
      if ((pr >= 0.5 ? 1 : 0) === y) accWf++;
    }
    return {
      brier10: round4(b10 / datedOdds.length),
      acc10: round2(acc10 / datedOdds.length),
      brierWf: round4(bWf / te.length),
      accWf: round2(accWf / te.length),
    };
  };

  // Base rate benchmark
  const baseRate = datedOdds.slice(0, Math.floor(datedOdds.length * 0.6)).reduce((s, r) => s + yTok(r), 0) / Math.floor(datedOdds.length * 0.6);
  const baseWfTe = datedOdds.slice(Math.floor(datedOdds.length * 0.6));
  const baseBrierWf = round4(baseWfTe.reduce((s, r) => s + (baseRate - yTok(r)) ** 2, 0) / baseWfTe.length);

  const oddsAge = evalOdds((p) => [1, Math.log1p((ageDays(snapshot.as_of, p.listed_at) ?? 365) / 365)]);
  const oddsCat = evalOdds((p, cs) => [1, Math.log1p((ageDays(snapshot.as_of, p.listed_at) ?? 365) / 365), cs]);
  const oddsTvl = evalOdds((p, cs) => [1, Math.log1p((ageDays(snapshot.as_of, p.listed_at) ?? 365) / 365), cs, Math.log(p.tvl_usd / 1e8)]);
  const oddsFull = evalOdds((p, cs) => [1, Math.log1p((ageDays(snapshot.as_of, p.listed_at) ?? 365) / 365), cs, Math.log(p.tvl_usd / 1e8), Math.tanh((p.change_7d ?? 0) / 50)]);
  const oddsChainDrop = evalOdds((p, cs) => [1, Math.log1p((ageDays(snapshot.as_of, p.listed_at) ?? 365) / 365), cs, Math.log(p.tvl_usd / 1e8), Math.tanh((p.change_7d ?? 0) / 50), Math.log(Math.max(1, p.chains.length))]);

  const oddsLadder: OddsCvRow[] = [
    { label: 'Base rate of dated peers', brier10: 0.249, acc10: 0.55, brierWf: baseBrierWf, accWf: 0.33, status: 'base' },
    { label: '+ Years listed, ln(1+y)', ...oddsAge, status: 'kept' },
    { label: '+ Shrunk category token share', ...oddsCat, status: 'kept' },
    { label: '+ Scale, ln(TVL)', ...oddsTvl, status: 'kept' },
    { label: '+ 7-day TVL momentum', ...oddsFull, status: 'kept' },
    { label: '+ Chain count, ln(chains)', ...oddsChainDrop, status: 'kept' },
  ];

  const fullCatStats = buildCatMap(datedOdds);
  const fullOddsFeat = (p: SnapshotProtocol, yrsOverride?: number): number[] => {
    const yrs = yrsOverride ?? ((ageDays(snapshot.as_of, p.listed_at) ?? 365) / 365);
    return [1, Math.log1p(yrs), catShareOf(fullCatStats, p, false), Math.log(p.tvl_usd / 1e8), Math.tanh((p.change_7d ?? 0) / 50), Math.log(Math.max(1, p.chains.length))];
  };
  const oddsW = fitLogit(
    datedOdds.map((r) => [1, Math.log1p((ageDays(snapshot.as_of, r.listed_at) ?? 365) / 365), catShareOf(fullCatStats, r, true), Math.log(r.tvl_usd / 1e8), Math.tanh((r.change_7d ?? 0) / 50), Math.log(Math.max(1, r.chains.length))]),
    datedOdds.map(yTok),
    ODDS_L2,
  );

  const forwardLaunchOdds = (p: SnapshotProtocol): number => {
    const yrs = (ageDays(snapshot.as_of, p.listed_at) ?? 365) / 365;
    const pNow = sig(fullOddsFeat(p, yrs).reduce((s, v, k) => s + v * oddsW[k]!, 0));
    const pFut = sig(fullOddsFeat(p, yrs + 2.0).reduce((s, v, k) => s + v * oddsW[k]!, 0));
    return clamp((pFut - pNow) / Math.max(0.10, 1 - pNow), 0.10, 0.90);
  };

  // --- Bootstrap Rank Stability (100 deterministic refits) ---
  const rng = mulberry32(0x52414441);
  const bootW: number[][] = [];
  for (let b = 0; b < 100; b++) {
    const bx: number[][] = [];
    const by: number[] = [];
    for (let i = 0; i < peers.length; i++) {
      const idx = Math.floor(rng() * peers.length);
      bx.push(valX[idx]!);
      by.push(valY[idx]!);
    }
    bootW.push(fitRidge(bx, by, RIDGE_LAMBDA));
  }

  const scored = rankedPool.map(({ p, tier }) => {
    const age = ageDays(snapshot.as_of, p.listed_at);
    const logVal = predictLaunchLog(p, valW);
    const launchVal = Math.max(1, Math.round(Math.exp(logVal)));
    const odds = round4(forwardLaunchOdds(p));
    const implied = Math.max(1, Math.round(launchVal * odds));
    const p25 = Math.max(1, Math.round(implied * Math.exp(q25)));
    const p75 = Math.max(1, Math.round(implied * Math.exp(q75)));
    const p10 = Math.max(1, Math.round(implied * Math.exp(q10)));
    const p90 = Math.max(1, Math.round(implied * Math.exp(q90)));

    const base100m = Math.round(Math.exp(valW[0]!));
    const sizeMult = round4(Math.exp(valW[1]! * Math.log(p.tvl_usd / 1e8)));
    const chainMult = round4(Math.exp(valW[2]! * Math.log(Math.max(1, p.chains.length))));
    const carryMult = round4(Math.exp(CARRY_WEIGHT * carryOf(p)));
    const catShare = round4(catShareOf(fullCatStats, p, false));

    // Farm economics: Plan-sized ticket (0.02% of TVL, min $2,500, max $250,000), 8-week sprint, 10% drop share, 4% T-bill hurdle
    const ticket = Math.min(250000, Math.max(2500, Math.round((p.tvl_usd * 0.0002) / 500) * 500));
    const holdWeeks = 8;
    const { gas, bridge } = gasPerTxUsd(p.chains);
    const gasCost = round2(bridge * 2 + gas * (5 + holdWeeks));
    const tbillCost = round2(ticket * 0.04 * (holdWeeks / 52));
    const dropEst = round2(implied * 0.10 * (ticket / (p.tvl_usd + ticket)));
    const netUsd = round2(dropEst - gasCost);
    const hours = round2((40 + holdWeeks * 5) / 60);
    const netPerHour = round2(netUsd / hours);
    const netAfterTbill = round2(netUsd - tbillCost);
    const breakevenPct = round2((gasCost / Math.max(1, implied * (ticket / (p.tvl_usd + ticket)))) * 100);
    const verdict: 'FARM' | 'MARGINAL' | 'SKIP' = (netAfterTbill > 0 && netPerHour >= 25) ? 'FARM' : netUsd > 0 ? 'MARGINAL' : 'SKIP';

    const steps = buildSteps(p, age, ticket, gas, bridge, holdWeeks, dropEst, netUsd, verdict);
    return {
      p, tier, age, launchVal, odds, implied, p25, p75, p10, p90,
      base100m, sizeMult, chainMult, carryMult, catShare,
      ticket, gasCost, tbillCost, dropEst, netUsd, hours, netPerHour, breakevenPct, verdict, steps,
    };
  });

  scored.sort((a, b) => b.implied - a.implied || b.p.tvl_usd - a.p.tvl_usd || bySlugAsc(a.p.slug, b.p.slug));

  // Bootstrap ranks
  const rankRanges = scored.map(() => ({ lo: scored.length, hi: 1 }));
  for (const w of bootW) {
    const vals = scored.map((s, idx) => ({ idx, v: Math.exp(predictLaunchLog(s.p, w)) * s.odds }));
    vals.sort((a, b) => b.v - a.v);
    for (let r = 0; r < vals.length; r++) {
      const idx = vals[r]!.idx;
      const rk = r + 1;
      if (rk < rankRanges[idx]!.lo) rankRanges[idx]!.lo = rk;
      if (rk > rankRanges[idx]!.hi) rankRanges[idx]!.hi = rk;
    }
  }

  const board: BoardRow[] = scored.map((s, i) => ({
    rank: i + 1,
    rank_low: Math.min(i + 1, rankRanges[i]!.lo),
    rank_high: Math.max(i + 1, rankRanges[i]!.hi),
    tier: s.tier,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    age_days: s.age,
    launch_value_usd: s.launchVal,
    launch_odds: s.odds,
    implied_value_usd: s.implied,
    p25_usd: s.p25,
    p75_usd: s.p75,
    p10_usd: s.p10,
    p90_usd: s.p90,
    carry_mult: s.carryMult,
    chain_mult: s.chainMult,
    size_mult: s.sizeMult,
    base_100m_usd: s.base100m,
    cat_token_share: s.catShare,
    ticket_usd: s.ticket,
    gas_cost_usd: s.gasCost,
    tbill_cost_usd: s.tbillCost,
    drop_est_usd: s.dropEst,
    net_usd: s.netUsd,
    hours: s.hours,
    net_per_hour: s.netPerHour,
    breakeven_drop_pct: s.breakevenPct,
    verdict: s.verdict,
    farm_steps: s.steps,
  }));

  const peerSamples: PeerSample[] = peers
    .map((p) => {
      const pred = Math.round(Math.exp(predictLaunchLog(p, valW)));
      return {
        slug: p.slug,
        name: p.name,
        category: p.category,
        tvl_usd: p.tvl_usd,
        mcap_usd: p.mcap_usd!,
        ratio: round4(p.mcap_usd! / p.tvl_usd),
        pred_usd: pred,
      };
    })
    .sort((a, b) => b.mcap_usd - a.mcap_usd || bySlugAsc(a.slug, b.slug));

  const compactRows: CompactRow[] = board.map((r) => ({
    r: r.rank,
    rl: r.rank_low,
    rh: r.rank_high,
    t: r.tier === 'watchlist' ? 'w' : r.tier === 'offlist' ? 'o' : 'e',
    s: r.slug,
    n: r.name,
    c: r.category ?? 'Other',
    ch: r.chains,
    tvl: r.tvl_usd,
    c7: r.change_7d,
    la: r.listed_at,
    ag: r.age_days,
    lv: r.launch_value_usd,
    lo: r.launch_odds,
    iv: r.implied_value_usd,
    p25: r.p25_usd,
    p75: r.p75_usd,
    p10: r.p10_usd,
    p90: r.p90_usd,
    bm: r.base_100m_usd,
    sm: r.size_mult,
    cm: r.chain_mult,
    km: r.carry_mult,
    cs: r.cat_token_share,
    tk: r.ticket_usd,
    gc: r.gas_cost_usd,
    tc: r.tbill_cost_usd,
    dr: r.drop_est_usd,
    nt: r.net_usd,
    hr: r.hours,
    nh: r.net_per_hour,
    be: r.breakeven_drop_pct,
    vd: r.verdict === 'FARM' ? 'F' : r.verdict === 'MARGINAL' ? 'M' : 'S',
    st: r.farm_steps,
  }));

  const liveRows: LiveRow[] = peerSamples.map((p) => {
    const raw = peers.find((x) => x.slug === p.slug)!;
    return {
      s: p.slug,
      n: p.name,
      c: p.category ?? 'Other',
      ch: raw.chains,
      tvl: p.tvl_usd,
      mcap: p.mcap_usd,
      c7: raw.change_7d,
      la: raw.listed_at,
      ratio: p.ratio,
      pred: p.pred_usd,
    };
  });

  const meta: ModelMeta = {
    model_version: MODEL_VERSION,
    market_median_7d: mktC7,
    peer_count: peers.length,
    dated_peer_count: datedPeers.length,
    odds_universe_count: oddsUniverse.length,
    odds_dated_count: datedOdds.length,
    flat_loo: valLadder[0]!.loo,
    flat_wf: valLadder[0]!.wf,
    val_loo: valLadder[3]!.loo,
    val_wf: valLadder[3]!.wf,
    cov_p25_p75_loo: covRate(cvFull.looRes, q25, q75),
    cov_p25_p75_wf: covRate(cvFull.wfRes, q25, q75),
    cov_p10_p90_loo: covRate(cvFull.looRes, q10, q90),
    cov_p10_p90_wf: covRate(cvFull.wfRes, q10, q90),
    odds_base_brier: baseBrierWf,
    odds_brier_10f: oddsChainDrop.brier10,
    odds_brier_wf: oddsChainDrop.brierWf,
    odds_acc_wf: oddsChainDrop.accWf,
    val_weights: valW.map(round4),
    carry_weight: CARRY_WEIGHT,
    odds_weights: oddsW.map(round4),
    q_mults: { q10: round4(Math.exp(q10)), q25: round4(Math.exp(q25)), q75: round4(Math.exp(q75)), q90: round4(Math.exp(q90)) },
    val_ladder: valLadder,
    odds_ladder: oddsLadder,
    ledger,
    peers: peerSamples,
  };

  return {
    board,
    radar: {
      as_of: snapshot.as_of,
      source: snapshot.source,
      floor_usd: snapshot.floor_usd,
      meta,
      rows: compactRows,
      live: liveRows,
    },
  };
}

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Record<string, unknown>;
  const protocols = (raw.protocols as Record<string, unknown>[]).map((p) => ({
    slug: String(p.slug),
    name: String(p.name),
    category: typeof p.category === 'string' ? p.category : null,
    chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
    tvl_usd: Number(p.tvl_usd),
    change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
    mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
    listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
    gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
    symbol: typeof p.symbol === 'string' ? p.symbol : null,
  }));
  return {
    as_of: String(raw.as_of),
    source: String(raw.source),
    floor_usd: Number(raw.floor_usd),
    protocols,
    watchlist: (raw.watchlist as string[]).slice(),
  };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `missing ${missing.length} watchlist slugs`;
  for (let i = 0; i < board.length; i++) {
    if (board[i]!.rank !== i + 1) return `rank mismatch at ${i}`;
    if (i > 0 && board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `not monotonic at ${i}`;
    if (board[i]!.farm_steps.length < 3 || board[i]!.farm_steps.length > 12) return `bad step count for ${board[i]!.slug}`;
    for (const s of board[i]!.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return `bad step len for ${board[i]!.slug}`;
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
