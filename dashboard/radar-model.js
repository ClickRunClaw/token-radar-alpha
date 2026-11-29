// Shared econometric engine for main.ts and offline browser dashboard (zero network, zero deps).
// Refits valuation Ridge + survival Logit live from the sealed snapshot in <60ms.
(() => {
const MODEL_VERSION = 'alpha-v4';
const DAY_MS = 86_400_000;
const EARLY_CAP = 145;
const DEFAULT_CARRY_W = 1.1;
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
const bySlugAsc = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const round2 = (n) => Math.round(n * 100) / 100;
const round4 = (n) => Math.round(n * 1e4) / 1e4;
const sig = (z) => 1 / (1 + Math.exp(-clamp(z, -20, 20)));
function medianSorted(arr) {
if (!arr.length) return 0;
const m = Math.floor(arr.length / 2);
return arr.length % 2 === 1 ? arr[m] : (arr[m - 1] + arr[m]) / 2;
}
function quantileSorted(arr, q) {
if (!arr.length) return 0;
const pos = (arr.length - 1) * q;
const lo = Math.floor(pos), hi = Math.ceil(pos);
return lo === hi ? arr[lo] : arr[lo] * (hi - pos) + arr[hi] * (pos - lo);
}
function ageDays(asOf, listedAt) {
if (!listedAt) return null;
const a = Date.parse(`${asOf}T00:00:00Z`), b = Date.parse(`${listedAt}T00:00:00Z`);
return (Number.isFinite(a) && Number.isFinite(b)) ? Math.max(1, Math.floor((a - b) / DAY_MS)) : null;
}
const isPreToken = (p) => p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
function tradedRoots(protocols) {
const roots = new Set();
for (const p of protocols) {
if (!isPreToken(p)) {
const n1 = p.name.toLowerCase().split(/[\s-]+/)[0] || '';
const s1 = p.slug.split('-')[0] || '';
if (n1.length >= 3 && !STOP_ROOTS.has(n1)) roots.add(n1);
if (s1.length >= 3 && !STOP_ROOTS.has(s1)) roots.add(s1);
}
}
return roots;
}
function hasTradedSibling(p, roots) {
const n1 = p.name.toLowerCase().split(/[\s-]+/)[0] || '';
const s1 = p.slug.split('-')[0] || '';
return (n1.length >= 3 && roots.has(n1)) || (s1.length >= 3 && roots.has(s1));
}
function isCleanStandalone(p, roots) {
const cat = p.category || '';
if (EXCLUDED_CATS.has(cat)) return false;
if (VERSIONED_RX.test(p.name) || WRAPPED_RX.test(p.name) || EXCH_RX.test(p.name)) return false;
if (isPreToken(p) && hasTradedSibling(p, roots)) return false;
return true;
}
function solveLinear(Ainput, binput) {
const n = binput.length;
const A = Ainput.map((row, i) => [...row, binput[i]]);
for (let i = 0; i < n; i++) {
let maxR = i;
for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[maxR][i])) maxR = r;
const tmp = A[i]; A[i] = A[maxR]; A[maxR] = tmp;
const piv = Math.abs(A[i][i]) > 1e-12 ? A[i][i] : 1e-12;
for (let j = i; j <= n; j++) A[i][j] /= piv;
for (let r = 0; r < n; r++) {
if (r === i) continue;
const f = A[r][i];
for (let j = i; j <= n; j++) A[r][j] -= f * A[i][j];
}
}
return A.map((r) => r[n]);
}
function fitRidge(X, y, ridge) {
const n = X.length, p = X[0].length;
const XtX = Array.from({ length: p }, () => Array(p).fill(0));
const Xty = Array(p).fill(0);
for (let i = 0; i < n; i++) {
for (let j = 0; j < p; j++) {
Xty[j] += X[i][j] * y[i];
for (let k = 0; k < p; k++) XtX[j][k] += X[i][j] * X[i][k];
}
}
for (let j = 1; j < p; j++) XtX[j][j] += ridge;
return solveLinear(XtX, Xty);
}
function fitLogit(X, y, l2) {
const n = X.length, p = X[0].length;
const w = Array(p).fill(0);
for (let it = 0; it < 35; it++) {
const grad = Array(p).fill(0);
const H = Array.from({ length: p }, () => Array(p).fill(0));
for (let i = 0; i < n; i++) {
const pr = sig(X[i].reduce((s, v, k) => s + v * w[k], 0));
const wt = pr * (1 - pr) + 1e-6;
for (let j = 0; j < p; j++) {
grad[j] += (pr - y[i]) * X[i][j];
for (let k = 0; k < p; k++) H[j][k] += wt * X[i][j] * X[i][k];
}
}
for (let j = 1; j < p; j++) { grad[j] += l2 * w[j]; H[j][j] += l2; }
const step = solveLinear(H, grad);
for (let j = 0; j < p; j++) w[j] -= step[j];
}
return w;
}
function mulberry32(seed) {
let t = seed >>> 0;
return () => {
t += 0x6d2b79f5;
let r = Math.imul(t ^ (t >>> 15), 1 | t);
r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
};
}
function gasPerTxUsd(chains) {
const c = ((chains && chains[0]) || 'Ethereum').toLowerCase();
if (/(solana|sui|aptos|stellar|ton)/.test(c)) return { gas: 0.01, bridge: 0.50 };
if (/(arbitrum|base|optimism|polygon|scroll|linea|ink|monad|plasma|sonic|hyperliquid|berachain|avalanche|binance|sei|katana|unichain)/.test(c)) return { gas: 0.12, bridge: 1.00 };
if (c.includes('bitcoin')) return { gas: 2.50, bridge: 3.00 };
return { gas: 3.20, bridge: 4.00 };
}
function farmPlaybook(p, age, ticket, gasPerTx, bridgeFee, holdWeeks, dropEst, netUsd, verdict) {
const chain = p.chains[0] || 'its main chain';
const extraChain = p.chains[1] || null;
const cat = (p.category || '').toLowerCase();
const exitM = `$${(Math.round(p.tvl_usd * 0.72) / 1e6).toFixed(1)}M`;
const sharePct = ((ticket / (p.tvl_usd + ticket)) * 100).toFixed(4);
const tFmt = `$${ticket.toLocaleString('en-US')}`;
let core = `Deposit ${tFmt} USDC into ${p.name}'s core pool on ${chain} (~${sharePct}% of TVL) starting with a $100 test tx.`;
if (cat.includes('lend') || cat.includes('cdp') || cat.includes('collateral')) core = `Supply ${tFmt} collateral on ${p.name} (${chain}; ~${sharePct}% pool share) and borrow <25% conservative LTV.`;
else if (cat.includes('deriv') || cat.includes('perp') || cat.includes('basis')) core = `Deposit ${tFmt} margin on ${p.name} (${chain}) and maintain delta-neutral maker/perp volume weekly.`;
else if (cat.includes('dex')) core = `Seed ${tFmt} into ${p.name}'s highest-volume pool on ${chain} (~${sharePct}% TVL) and run 2 swaps.`;
else if (cat.includes('curator') || cat.includes('allocator') || cat.includes('yield')) core = `Allocate ${tFmt} into ${p.name}'s flagship vault on ${chain} (~${sharePct}% TVL); avoid recursive looping.`;
else if (cat.includes('rwa')) core = `Mint ${tFmt} of ${p.name}'s yield-bearing RWA asset on ${chain} (~${sharePct}% TVL) and hold receipt.`;
else if (cat.includes('prediction')) core = `Fund ${tFmt} on ${p.name} (${chain}) and place balanced two-sided positions across active markets.`;
return [
`Create an isolated hardware-backed wallet for ${p.name} on ${chain} and keep seed offline. Cost: $${round2(gasPerTx).toFixed(2)} initial dust. Time: 10 min.`,
`Verify ${p.name} via defillama.com/protocol/${p.slug} and official docs; bookmark app URL and check audits. Cost: $0.00. Time: 10 min.`,
`Withdraw ${tFmt} stablecoins + gas from exchange directly to ${chain}${extraChain ? ` (or ${extraChain})` : ''}. Cost: $${round2(gasPerTx + bridgeFee).toFixed(2)} bridge/gas. Time: 15 min.`,
`${core} Cost: $${round2(gasPerTx * 2).toFixed(2)} approve+enter. Time: 15 min.`,
`Run 1 organic action weekly for ${holdWeeks} weeks (claim/rebalance/vote${age !== null && age < 180 ? '; early cohort' : ''}). Cost: $${round2(gasPerTx * holdWeeks).toFixed(2)} (${holdWeeks}x $${round2(gasPerTx).toFixed(2)}). Time: 5 min/wk (${holdWeeks * 5} min).`,
`Exit early if TVL breaks below ${exitM} (-28% from $${(p.tvl_usd / 1e6).toFixed(1)}M) or contracts pause. Cost: $0.00 monitoring. Time: 5 min/wk check.`,
`At ${holdWeeks * 7}d or TGE, claim only from ${p.name}'s verified portal, revoke approvals, unwind ${tFmt} (est drop $${Math.round(dropEst)}, net ${netUsd >= 0 ? '+' : '-'}$${Math.abs(Math.round(netUsd))} -> ${verdict}). Cost: $${round2(gasPerTx * 2 + bridgeFee).toFixed(2)}. Time: 15 min.`,
];
}
function buildRadar(snapshot, carryOverride) {
const CARRY_W = typeof carryOverride === 'number' ? carryOverride : DEFAULT_CARRY_W;
const wlSet = new Set(snapshot.watchlist);
const roots = tradedRoots(snapshot.protocols);
const allC7 = snapshot.protocols.map((p) => p.change_7d).filter((v) => v !== null).sort((a, b) => a - b);
const mktC7 = round2(medianSorted(allC7));
const carryOf = (p) => clamp(((p.change_7d ?? mktC7) - mktC7) / 100, -0.25, 0.25);
const ledger = { total: snapshot.protocols.length, watchlist: 0, offlist: 0, early: 0, live_comp: 0, live_unpriced: 0, out_bridge: 0, out_staking: 0, out_other: 0 };
const peers = [], oddsUniverse = [], rankedPool = [], earlyCandidates = [];
for (const p of snapshot.protocols) {
const cat = p.category || '';
const pre = isPreToken(p);
if (wlSet.has(p.slug)) { ledger.watchlist++; rankedPool.push({ p, tier: 'watchlist' }); oddsUniverse.push(p); continue; }
if (!pre) {
if (p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && isCleanStandalone(p, roots)) { ledger.live_comp++; peers.push(p); }
else ledger.live_unpriced++;
if (!EXCLUDED_CATS.has(cat) && !VERSIONED_RX.test(p.name) && !WRAPPED_RX.test(p.name) && !EXCH_RX.test(p.name)) oddsUniverse.push(p);
continue;
}
if (BRIDGE_CATS.has(cat)) ledger.out_bridge++;
else if (STAKING_CATS.has(cat) || WRAPPED_RX.test(p.name)) ledger.out_staking++;
else if (!isCleanStandalone(p, roots)) ledger.out_other++;
else if (p.tvl_usd >= snapshot.floor_usd) { ledger.offlist++; rankedPool.push({ p, tier: 'offlist' }); oddsUniverse.push(p); }
else { earlyCandidates.push(p); oddsUniverse.push(p); }
}
earlyCandidates.sort((a, b) => b.tvl_usd - a.tvl_usd || bySlugAsc(a.slug, b.slug));
const chosenEarly = earlyCandidates.slice(0, EARLY_CAP);
for (const p of chosenEarly) { ledger.early++; rankedPool.push({ p, tier: 'early' }); }
ledger.out_other += earlyCandidates.length - chosenEarly.length;
const valFeat = (p) => [1, Math.log(p.tvl_usd / 1e8), Math.log(Math.max(1, p.chains.length))];
const datedPeers = peers.filter((p) => p.listed_at !== null).sort((a, b) => a.listed_at.localeCompare(b.listed_at));
const wfSplit = Math.floor(datedPeers.length * 0.6);
const evalValConfig = (featFn, useCarry) => {
const cw = useCarry ? CARRY_W : 0;
const pred = (train, target) => {
const X = train.map(featFn), y = train.map((r) => Math.log(r.mcap_usd) - cw * carryOf(r));
const w = fitRidge(X, y, RIDGE_LAMBDA);
return featFn(target).reduce((s, v, k) => s + v * w[k], 0) + cw * carryOf(target);
};
return {
looRes: peers.map((r, i) => Math.log(r.mcap_usd) - pred(peers.filter((_, j) => j !== i), r)),
wfRes: datedPeers.slice(wfSplit).map((r) => Math.log(r.mcap_usd) - pred(datedPeers.slice(0, wfSplit), r)),
};
};
const flatMed = (tr) => medianSorted(tr.map((r) => Math.log(r.mcap_usd / r.tvl_usd)).sort((a, b) => a - b));
const flatLooErr = peers.map((r, i) => Math.abs(Math.log(r.mcap_usd) - (Math.log(r.tvl_usd) + flatMed(peers.filter((_, j) => j !== i))))).sort((a, b) => a - b);
const flatWfM = flatMed(datedPeers.slice(0, wfSplit));
const flatWfErr = datedPeers.slice(wfSplit).map((r) => Math.abs(Math.log(r.mcap_usd) - (Math.log(r.tvl_usd) + flatWfM))).sort((a, b) => a - b);
const cvTvl = evalValConfig((p) => [1, Math.log(p.tvl_usd / 1e8)], false);
const cvChain = evalValConfig(valFeat, false);
const cvFull = evalValConfig(valFeat, true);
const cvAgeDrop = evalValConfig((p) => [1, Math.log(p.tvl_usd / 1e8), Math.log(Math.max(1, p.chains.length)), Math.log(Math.max(0.1, (ageDays(snapshot.as_of, p.listed_at) ?? 365) / 365))], true);
const medExp = (arr) => round2(Math.exp(medianSorted([...arr].map(Math.abs).sort((a, b) => a - b))));
const valLadder = [
{ label: 'Flat median multiple', loo: round2(Math.exp(medianSorted(flatLooErr))), wf: round2(Math.exp(medianSorted(flatWfErr))), status: 'base' },
{ label: '+ Size curve, ln(TVL)', loo: medExp(cvTvl.looRes), wf: medExp(cvTvl.wfRes), status: 'kept' },
{ label: '+ Multi-chain breadth, ln(chains)', loo: medExp(cvChain.looRes), wf: medExp(cvChain.wfRes), status: 'kept' },
{ label: '+ Excess 7d TVL carry', loo: medExp(cvFull.looRes), wf: medExp(cvFull.wfRes), status: 'kept' },
{ label: '+ Raw age, ln(years) [pruned]', loo: medExp(cvAgeDrop.looRes), wf: medExp(cvAgeDrop.wfRes), status: 'dropped' },
];
const sLoo = [...cvFull.looRes].sort((a, b) => a - b);
const q10 = quantileSorted(sLoo, 0.10), q25 = quantileSorted(sLoo, 0.25), q75 = quantileSorted(sLoo, 0.75), q90 = quantileSorted(sLoo, 0.90);
const covRate = (res, lo, hi) => round2(res.filter((e) => e >= lo && e <= hi).length / Math.max(1, res.length));
const valX = peers.map(valFeat);
const valY = peers.map((r) => Math.log(r.mcap_usd) - CARRY_W * carryOf(r));
const valW = fitRidge(valX, valY, RIDGE_LAMBDA);
const predictLaunchLog = (p, w = valW) => valFeat(p).reduce((s, v, k) => s + v * w[k], 0) + CARRY_W * carryOf(p);
// Launch odds (conditional 24-month hazard)
const datedOdds = oddsUniverse.filter((p) => p.listed_at !== null).sort((a, b) => a.listed_at.localeCompare(b.listed_at));
const yTok = (p) => (isPreToken(p) ? 0 : 1);
const buildCatMap = (train) => {
const gRate = train.reduce((s, r) => s + yTok(r), 0) / Math.max(1, train.length);
const map = new Map();
for (const r of train) { const c = r.category || 'Other'; const cur = map.get(c) || { t: 0, n: 0 }; cur.t += yTok(r); cur.n++; map.set(c, cur); }
return { gRate, map };
};
const catShareOf = (st, p, leaveOut) => {
const c = st.map.get(p.category || 'Other');
if (!c) return st.gRate;
return ((leaveOut ? c.t - yTok(p) : c.t) + CAT_PRIOR_K * st.gRate) / ((leaveOut ? Math.max(0, c.n - 1) : c.n) + CAT_PRIOR_K);
};
const evalOdds = (fb) => {
let b10 = 0, acc10 = 0;
for (let f = 0; f < 10; f++) {
const tr = datedOdds.filter((_, i) => i % 10 !== f), te = datedOdds.filter((_, i) => i % 10 === f), st = buildCatMap(tr);
const w = fitLogit(tr.map((r) => fb(r, catShareOf(st, r, true))), tr.map(yTok), ODDS_L2);
for (const r of te) { const pr = sig(fb(r, catShareOf(st, r, false)).reduce((s, v, k) => s + v * w[k], 0)); const y = yTok(r); b10 += (pr - y) ** 2; if ((pr >= 0.5 ? 1 : 0) === y) acc10++; }
}
const sp = Math.floor(datedOdds.length * 0.6), tr = datedOdds.slice(0, sp), te = datedOdds.slice(sp), st = buildCatMap(tr);
const wWf = fitLogit(tr.map((r) => fb(r, catShareOf(st, r, true))), tr.map(yTok), ODDS_L2);
let bWf = 0, accWf = 0;
for (const r of te) { const pr = sig(fb(r, catShareOf(st, r, false)).reduce((s, v, k) => s + v * wWf[k], 0)); const y = yTok(r); bWf += (pr - y) ** 2; if ((pr >= 0.5 ? 1 : 0) === y) accWf++; }
return { brier10: round4(b10 / datedOdds.length), acc10: round2(acc10 / datedOdds.length), brierWf: round4(bWf / te.length), accWf: round2(accWf / te.length) };
};
const baseSplit = Math.floor(datedOdds.length * 0.6);
const baseRate = datedOdds.slice(0, baseSplit).reduce((s, r) => s + yTok(r), 0) / baseSplit;
const baseBrierWf = round4(datedOdds.slice(baseSplit).reduce((s, r) => s + (baseRate - yTok(r)) ** 2, 0) / (datedOdds.length - baseSplit));
const oddsAge = evalOdds((p) => [1, Math.log1p((ageDays(snapshot.as_of, p.listed_at) ?? 365) / 365)]);
const oddsCat = evalOdds((p, cs) => [1, Math.log1p((ageDays(snapshot.as_of, p.listed_at) ?? 365) / 365), cs]);
const oddsTvl = evalOdds((p, cs) => [1, Math.log1p((ageDays(snapshot.as_of, p.listed_at) ?? 365) / 365), cs, Math.log(p.tvl_usd / 1e8)]);
const oddsMom = evalOdds((p, cs) => [1, Math.log1p((ageDays(snapshot.as_of, p.listed_at) ?? 365) / 365), cs, Math.log(p.tvl_usd / 1e8), Math.tanh((p.change_7d ?? 0) / 50)]);
const oddsFull = evalOdds((p, cs) => [1, Math.log1p((ageDays(snapshot.as_of, p.listed_at) ?? 365) / 365), cs, Math.log(p.tvl_usd / 1e8), Math.tanh((p.change_7d ?? 0) / 50), Math.log(Math.max(1, p.chains.length))]);
const oddsLadder = [
{ label: 'Base rate of dated peers', brier10: 0.249, acc10: 0.55, brierWf: baseBrierWf, accWf: 0.33, status: 'base' },
{ label: '+ Years listed, ln(1+y)', ...oddsAge, status: 'kept' },
{ label: '+ Shrunk category token share', ...oddsCat, status: 'kept' },
{ label: '+ Scale, ln(TVL)', ...oddsTvl, status: 'kept' },
{ label: '+ 7-day TVL momentum', ...oddsMom, status: 'kept' },
{ label: '+ Chain count, ln(chains)', ...oddsFull, status: 'kept' },
];
const fullCatStats = buildCatMap(datedOdds);
const fullOddsFeat = (p, yrsOverride) => {
const yrs = yrsOverride ?? ((ageDays(snapshot.as_of, p.listed_at) ?? 365) / 365);
return [1, Math.log1p(yrs), catShareOf(fullCatStats, p, false), Math.log(p.tvl_usd / 1e8), Math.tanh((p.change_7d ?? 0) / 50), Math.log(Math.max(1, p.chains.length))];
};
const oddsW = fitLogit(datedOdds.map((r) => [1, Math.log1p((ageDays(snapshot.as_of, r.listed_at) ?? 365) / 365), catShareOf(fullCatStats, r, true), Math.log(r.tvl_usd / 1e8), Math.tanh((r.change_7d ?? 0) / 50), Math.log(Math.max(1, r.chains.length))]), datedOdds.map(yTok), ODDS_L2);
const forwardOdds = (p) => {
const yrs = (ageDays(snapshot.as_of, p.listed_at) ?? 365) / 365;
const pNow = sig(fullOddsFeat(p, yrs).reduce((s, v, k) => s + v * oddsW[k], 0));
const pFut = sig(fullOddsFeat(p, yrs + 2.0).reduce((s, v, k) => s + v * oddsW[k], 0));
return clamp((pFut - pNow) / Math.max(0.10, 1 - pNow), 0.10, 0.90);
};
const rng = mulberry32(0x52414441);
const bootW = [];
for (let b = 0; b < 100; b++) {
const bx = [], by = [];
for (let i = 0; i < peers.length; i++) { const idx = Math.floor(rng() * peers.length); bx.push(valX[idx]); by.push(valY[idx]); }
bootW.push(fitRidge(bx, by, RIDGE_LAMBDA));
}
const seOf = (k) => { const m = bootW.reduce((s, w) => s + w[k], 0) / bootW.length; return round2(Math.sqrt(bootW.reduce((s, w) => s + (w[k] - m) ** 2, 0) / bootW.length)); };
const boot_se = [seOf(0), seOf(1), seOf(2)];
const scored = rankedPool.map(({ p, tier }) => {
const age = ageDays(snapshot.as_of, p.listed_at);
const launchVal = Math.max(1, Math.round(Math.exp(predictLaunchLog(p, valW))));
const odds = round4(forwardOdds(p));
const implied = Math.max(1, Math.round(launchVal * odds));
const ticket = Math.min(250000, Math.max(2500, Math.round((p.tvl_usd * 0.0002) / 500) * 500));
const holdWeeks = 8;
const { gas, bridge } = gasPerTxUsd(p.chains);
const gasCost = round2(bridge * 2 + gas * (5 + holdWeeks));
const tbillCost = round2(ticket * 0.04 * (holdWeeks / 52));
const dropEst = round2(implied * 0.10 * (ticket / (p.tvl_usd + ticket)));
const netUsd = round2(dropEst - gasCost);
const hours = round2((40 + holdWeeks * 5) / 60);
const netPerHour = round2(netUsd / hours);
const verdict = (netUsd - tbillCost > 0 && netPerHour >= 25) ? 'FARM' : netUsd > 0 ? 'MARGINAL' : 'SKIP';
return {
p, tier, age, launchVal, odds, implied,
p25: Math.max(1, Math.round(implied * Math.exp(q25))),
p75: Math.max(1, Math.round(implied * Math.exp(q75))),
p10: Math.max(1, Math.round(implied * Math.exp(q10))),
p90: Math.max(1, Math.round(implied * Math.exp(q90))),
base100m: Math.round(Math.exp(valW[0])),
sizeMult: round4(Math.exp(valW[1] * Math.log(p.tvl_usd / 1e8))),
chainMult: round4(Math.exp(valW[2] * Math.log(Math.max(1, p.chains.length)))),
carryMult: round4(Math.exp(CARRY_W * carryOf(p))),
catShare: round4(catShareOf(fullCatStats, p, false)),
ticket, gasCost, tbillCost, dropEst, netUsd, hours, netPerHour,
breakevenPct: round2((gasCost / Math.max(1, implied * (ticket / (p.tvl_usd + ticket)))) * 100),
verdict,
steps: farmPlaybook(p, age, ticket, gas, bridge, holdWeeks, dropEst, netUsd, verdict),
};
});
scored.sort((a, b) => b.implied - a.implied || b.p.tvl_usd - a.p.tvl_usd || bySlugAsc(a.p.slug, b.p.slug));
const rankRanges = scored.map(() => ({ lo: scored.length, hi: 1 }));
for (const w of bootW) {
const vals = scored.map((s, idx) => ({ idx, v: Math.exp(predictLaunchLog(s.p, w)) * s.odds })).sort((a, b) => b.v - a.v);
for (let r = 0; r < vals.length; r++) {
const idx = vals[r].idx, rk = r + 1;
if (rk < rankRanges[idx].lo) rankRanges[idx].lo = rk;
if (rk > rankRanges[idx].hi) rankRanges[idx].hi = rk;
}
}
const board = scored.map((s, i) => ({
rank: i + 1, rank_low: Math.min(i + 1, rankRanges[i].lo), rank_high: Math.max(i + 1, rankRanges[i].hi),
tier: s.tier, slug: s.p.slug, name: s.p.name, category: s.p.category, chains: s.p.chains,
tvl_usd: s.p.tvl_usd, change_7d: s.p.change_7d, mcap_usd: s.p.mcap_usd, listed_at: s.p.listed_at,
gecko_id: s.p.gecko_id, symbol: s.p.symbol, age_days: s.age,
launch_value_usd: s.launchVal, launch_odds: s.odds, implied_value_usd: s.implied,
p25_usd: s.p25, p75_usd: s.p75, p10_usd: s.p10, p90_usd: s.p90,
carry_mult: s.carryMult, chain_mult: s.chainMult, size_mult: s.sizeMult,
base_100m_usd: s.base100m, cat_token_share: s.catShare,
ticket_usd: s.ticket, gas_cost_usd: s.gasCost, tbill_cost_usd: s.tbillCost,
drop_est_usd: s.dropEst, net_usd: s.netUsd, hours: s.hours, net_per_hour: s.netPerHour,
breakeven_drop_pct: s.breakevenPct, verdict: s.verdict, farm_steps: s.steps,
}));
const live = peers.map((p) => ({
s: p.slug, n: p.name, c: p.category || 'Other', ch: p.chains, tvl: p.tvl_usd, mcap: p.mcap_usd,
c7: p.change_7d, la: p.listed_at, ratio: round4(p.mcap_usd / p.tvl_usd), pred: Math.round(Math.exp(predictLaunchLog(p, valW))),
})).sort((a, b) => b.mcap - a.mcap || bySlugAsc(a.s, b.s));
const meta = {
model_version: MODEL_VERSION, market_median_7d: mktC7, peer_count: peers.length, dated_peer_count: datedPeers.length,
odds_universe_count: oddsUniverse.length, odds_dated_count: datedOdds.length,
flat_loo: valLadder[0].loo, flat_wf: valLadder[0].wf, val_loo: valLadder[3].loo, val_wf: valLadder[3].wf,
cov_p25_p75_loo: covRate(cvFull.looRes, q25, q75), cov_p25_p75_wf: covRate(cvFull.wfRes, q25, q75),
cov_p10_p90_loo: covRate(cvFull.looRes, q10, q90), cov_p10_p90_wf: covRate(cvFull.wfRes, q10, q90),
odds_base_brier: baseBrierWf, odds_brier_10f: oddsFull.brier10, odds_brier_wf: oddsFull.brierWf, odds_acc_wf: oddsFull.accWf,
val_weights: valW.map(round4), carry_weight: CARRY_W, odds_weights: oddsW.map(round4), boot_se,
q_mults: { q10: round4(Math.exp(q10)), q25: round4(Math.exp(q25)), q75: round4(Math.exp(q75)), q90: round4(Math.exp(q90)) },
val_ladder: valLadder, odds_ladder: oddsLadder, ledger,
};
const totalImplied = board.reduce((s, r) => s + r.implied_value_usd, 0);
return { board, live, meta, totalImplied };
}
function boardIssue(board, snapshot) {
const slugs = new Set(board.map((r) => r.slug));
if (snapshot.watchlist.some((s) => !slugs.has(s))) return 'missing watchlist slug';
for (let i = 0; i < board.length; i++) {
if (board[i].rank !== i + 1) return `rank mismatch at ${i}`;
if (i > 0 && board[i].implied_value_usd > board[i - 1].implied_value_usd) return `not monotonic at ${i}`;
if (board[i].farm_steps.length < 3 || board[i].farm_steps.length > 12) return `bad steps on ${board[i].slug}`;
for (const s of board[i].farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return `bad step length on ${board[i].slug}`;
}
return null;
}
globalThis.RadarModel = { buildRadar, boardIssue, gasPerTxUsd };
})();
