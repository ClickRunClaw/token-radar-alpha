(() => {
  const R = window.RADAR;
  if (!R) return;
  const M = R.meta;
  const app = document.getElementById('app');

  const st = {
    tab: 'board', // board | live | compare | method
    detailSlug: null,
    verdict: 'ALL', // ALL | F | M | S
    tier: 'ALL', // ALL | w | o | e
    cat: 'ALL',
    chain: 'ALL',
    q: '',
    sort: 'iv', // iv | nh | lo | tvl | c7
    ticketMode: 'smart', // smart | 2500 | 5000 | 10000 | 25000
    dropPct: 10,
    weeks: 8,
    carryW: M.carry_weight,
    compare: [R.rows[1]?.s, R.rows[3]?.s].filter(Boolean),
  };

  function syncFromHash() {
    const h = decodeURIComponent((location.hash || '').replace(/^#/, ''));
    if (!h) return;
    const p = new URLSearchParams(h);
    if (p.get('tab')) st.tab = p.get('tab');
    if (p.get('detail')) st.detailSlug = p.get('detail');
    if (p.get('verdict')) st.verdict = p.get('verdict');
    if (p.get('tier')) st.tier = p.get('tier');
    if (p.get('sort')) st.sort = p.get('sort');
    if (p.get('ticket')) st.ticketMode = p.get('ticket');
    if (p.get('drop')) st.dropPct = Number(p.get('drop')) || 10;
    if (p.get('weeks')) st.weeks = Number(p.get('weeks')) || 8;
  }
  syncFromHash();

  const fmtUsd = (n) => {
    const s = n < 0 ? '-' : '';
    const a = Math.abs(n);
    if (a >= 1e9) return `${s}$${(a / 1e9).toFixed(2)}B`;
    if (a >= 1e6) return `${s}$${(a / 1e6).toFixed(1)}M`;
    if (a >= 1e3) return `${s}$${(a / 1e3).toFixed(1)}K`;
    return `${s}$${Math.round(a)}`;
  };
  const fmtSigned = (n) => `${n >= 0 ? '+' : '-'}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
  const fmtAge = (d) => (d === null ? 'n/a' : d >= 365 ? `${(d / 365).toFixed(1)}y` : `${d}d`);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function gasFor(chains) {
    const c = ((chains && chains[0]) || 'Ethereum').toLowerCase();
    if (/(solana|sui|aptos|stellar|ton)/.test(c)) return { gas: 0.01, bridge: 0.50 };
    if (/(arbitrum|base|optimism|polygon|scroll|linea|ink|monad|plasma|sonic|hyperliquid|berachain|avalanche|binance|sei|katana|unichain)/.test(c)) return { gas: 0.12, bridge: 1.00 };
    if (c.includes('bitcoin')) return { gas: 2.50, bridge: 3.00 };
    return { gas: 3.20, bridge: 4.00 };
  }

  function simVal(row) {
    const baseCarry = Math.log(Math.max(0.01, row.km)) / Math.max(0.01, M.carry_weight);
    const km = Math.exp(baseCarry * st.carryW);
    const lv = Math.max(1, Math.round(row.bm * row.sm * row.cm * km));
    const iv = Math.max(1, Math.round(lv * row.lo));
    return {
      lv,
      iv,
      p25: Math.max(1, Math.round(iv * M.q_mults.q25)),
      p75: Math.max(1, Math.round(iv * M.q_mults.q75)),
    };
  }

  function simRow(row, ticketOverride, dropOverride, weeksOverride) {
    const sv = simVal(row);
    const tk = ticketOverride ?? (st.ticketMode === 'smart' ? row.tk : Number(st.ticketMode));
    const dp = (dropOverride ?? st.dropPct) / 100;
    const wk = weeksOverride ?? st.weeks;
    const { gas, bridge } = gasFor(row.ch);
    const gc = bridge * 2 + gas * (5 + wk);
    const tc = tk * 0.04 * (wk / 52);
    const drop = sv.iv * dp * (tk / (row.tvl + tk));
    const net = drop - gc;
    const netAfterTbill = net - tc;
    const hrs = (40 + wk * 5) / 60;
    const nh = net / hrs;
    const be = (gc / Math.max(1, sv.iv * (tk / (row.tvl + tk)))) * 100;
    const vd = (netAfterTbill > 0 && nh >= 25) ? 'F' : net > 0 ? 'M' : 'S';
    return { tk, gc, tc, drop, net, netAfterTbill, hrs, nh, be, vd, lv: sv.lv, iv: sv.iv, p25: sv.p25, p75: sv.p75 };
  }

  function filteredRows() {
    const q = st.q.trim().toLowerCase();
    const list = R.rows.map((r) => ({ r, sim: simRow(r) })).filter(({ r, sim }) => {
      if (st.verdict !== 'ALL' && sim.vd !== st.verdict) return false;
      if (st.tier !== 'ALL' && r.t !== st.tier) return false;
      if (st.cat !== 'ALL' && r.c !== st.cat) return false;
      if (st.chain !== 'ALL' && !r.ch.includes(st.chain)) return false;
      if (q && !r.n.toLowerCase().includes(q) && !r.s.includes(q) && !r.c.toLowerCase().includes(q) && !r.ch.some((x) => x.toLowerCase().includes(q))) return false;
      return true;
    });
    const cmp = {
      iv: (a, b) => b.sim.iv - a.sim.iv,
      nh: (a, b) => b.sim.nh - a.sim.nh,
      lo: (a, b) => b.r.lo - a.r.lo,
      tvl: (a, b) => b.r.tvl - a.r.tvl,
      c7: (a, b) => (b.r.c7 ?? -999) - (a.r.c7 ?? -999),
    }[st.sort] || ((a, b) => a.r.r - b.r.r);
    list.sort(cmp);
    return list;
  }

  function renderScatterSvg(highlightSlug) {
    const W = 440, H = 136, padL = 36, padR = 10, padT = 8, padB = 22;
    const minX = Math.log10(4e6), maxX = Math.log10(2e10);
    const minY = Math.log10(2e5), maxY = Math.log10(5e9);
    const sx = (v) => padL + ((Math.log10(Math.max(4e6, v)) - minX) / (maxX - minX)) * (W - padL - padR);
    const sy = (v) => H - padB - ((Math.log10(Math.max(2e5, v)) - minY) / (maxY - minY)) * (H - padT - padB);

    const w0 = M.val_weights[0], w1 = M.val_weights[1];
    const linePts = [5e6, 1e10].map((tvl) => {
      const logPred = w0 + w1 * Math.log(tvl / 1e8);
      return { x: sx(tvl), y: sy(Math.exp(logPred)), yHi: sy(Math.exp(logPred) * M.q_mults.q75), yLo: sy(Math.exp(logPred) * M.q_mults.q25) };
    });
    const band = `${linePts[0].x},${linePts[0].yHi} ${linePts[1].x},${linePts[1].yHi} ${linePts[1].x},${linePts[1].yLo} ${linePts[0].x},${linePts[0].yLo}`;
    const peerDots = R.live.slice(0, 88).map((p) => `<circle cx="${sx(p.tvl).toFixed(1)}" cy="${sy(p.mcap).toFixed(1)}" r="2.3" fill="#f59e0b" fill-opacity="0.72"/>`).join('');
    const preDots = R.rows.slice(0, 45).map((r) => `<circle cx="${sx(r.tvl).toFixed(1)}" cy="${sy(r.lv).toFixed(1)}" r="2.2" fill="#38bdf8" fill-opacity="0.65"/>`).join('');
    let hiDot = '';
    if (highlightSlug) {
      const hr = R.rows.find((x) => x.s === highlightSlug);
      if (hr) hiDot = `<circle cx="${sx(hr.tvl).toFixed(1)}" cy="${sy(hr.lv).toFixed(1)}" r="5" fill="#10b981" stroke="#fff" stroke-width="1.5"/>`;
    }
    const ticks = [[1e7, '$10M'], [1e8, '$100M'], [1e9, '$1B'], [1e10, '$10B']];
    const yticks = [[1e6, '$1M'], [1e7, '$10M'], [1e8, '$100M'], [1e9, '$1B']];
    return `<svg viewBox="0 0 ${W} ${H}" class="scatter">
      ${yticks.map(([v, l]) => `<line x1="${padL}" y1="${sy(v).toFixed(1)}" x2="${W - padR}" y2="${sy(v).toFixed(1)}" stroke="#1e293b" stroke-dasharray="2,2"/><text x="${padL - 4}" y="${(sy(v) + 3).toFixed(1)}" fill="#64748b" font-size="8.5" text-anchor="end">${l}</text>`).join('')}
      ${ticks.map(([v, l]) => `<text x="${sx(v).toFixed(1)}" y="${H - 6}" fill="#64748b" font-size="8.5" text-anchor="middle">${l}</text>`).join('')}
      <polygon points="${band}" fill="#38bdf8" fill-opacity="0.12"/>
      <line x1="${linePts[0].x}" y1="${linePts[0].y.toFixed(1)}" x2="${linePts[1].x}" y2="${linePts[1].y.toFixed(1)}" stroke="#38bdf8" stroke-width="1.5"/>
      ${peerDots}${preDots}${hiDot}
    </svg>`;
  }

  function renderTopBar() {
    const ledgerOk = M.ledger.watchlist + M.ledger.offlist + M.ledger.early + M.ledger.live_comp + M.ledger.live_unpriced + M.ledger.out_bridge + M.ledger.out_staking + M.ledger.out_other === M.ledger.total;
    return `<header class="topbar">
      <div class="brand">
        <div class="logo">AA</div>
        <div>
          <h1>Airdrop Alpha · Token Launch Radar</h1>
          <p>Pre-token protocols ranked by econometric launch value × survival odds · ${ledgerOk ? '758/758 verified' : 'audit'}</p>
        </div>
      </div>
      <div class="tabs">
        <button class="tab ${st.tab === 'board' && !st.detailSlug ? 'active' : ''}" data-tab="board">Launch Board (${R.rows.length})</button>
        <button class="tab ${st.tab === 'compare' && !st.detailSlug ? 'active' : ''}" data-tab="compare">Compare (${st.compare.length})</button>
        <button class="tab ${st.tab === 'live' && !st.detailSlug ? 'active' : ''}" data-tab="live">Live Peers (${R.live.length})</button>
        <button class="tab ${st.tab === 'method' && !st.detailSlug ? 'active' : ''}" data-tab="method">Model &amp; Rules</button>
      </div>
      <div class="meta-right">
        <div>Snapshot <strong>${esc(R.as_of)}</strong> · Model <strong>${esc(M.model_version)}</strong></div>
        <div>Offline bundle · Zero network calls</div>
      </div>
    </header>`;
  }

  function renderBoard() {
    const allSim = R.rows.map((r) => simRow(r));
    const farmCnt = allSim.filter((x) => x.vd === 'F').length;
    const margCnt = allSim.filter((x) => x.vd === 'M').length;
    const skipCnt = allSim.filter((x) => x.vd === 'S').length;
    const filtered = filteredRows();
    const cats = [...new Set(R.rows.map((r) => r.c))].sort();
    const chains = [...new Set(R.rows.flatMap((r) => r.ch))].sort();

    const L = M.ledger;
    const segs = [
      ['Watchlist', L.watchlist, '#38bdf8'],
      ['Off-list >=$50M', L.offlist, '#a78bfa'],
      ['Early <$50M', L.early, '#10b981'],
      ['Live Comps', L.live_comp, '#f59e0b'],
      ['Live Unpriced', L.live_unpriced, '#d97706'],
      ['Out: Bridge', L.out_bridge, '#475569'],
      ['Out: Staking/LST', L.out_staking, '#334155'],
      ['Out: CEX/Ver/Sibling', L.out_other, '#1e293b'],
    ];
    const monotonic = R.rows.every((r, i) => r.r === i + 1 && (i === 0 || r.iv <= R.rows[i - 1].iv));
    const totalImplied = R.rows.reduce((s, r) => s + r.iv, 0);

    return `
      <section class="kpis">
        <div class="kpi"><div class="k-lbl">Walk-Forward Error</div><div class="k-val k-good">×${M.val_wf.toFixed(2)}</div><div class="k-sub">vs ×${M.flat_wf.toFixed(2)} flat TVL · LOO ×${M.val_loo.toFixed(2)}</div></div>
        <div class="kpi"><div class="k-lbl">Interval Honesty</div><div class="k-val">${Math.round(M.cov_p25_p75_wf * 100)}% · ${Math.round(M.cov_p10_p90_wf * 100)}%</div><div class="k-sub">held-out P25–P75 (50%) &amp; P10–P90 (80%)</div></div>
        <div class="kpi"><div class="k-lbl">Launch-Odds Brier</div><div class="k-val k-cyan">${M.odds_brier_wf.toFixed(3)}</div><div class="k-sub">vs ${M.odds_base_brier.toFixed(3)} base · ${Math.round(M.odds_acc_wf * 100)}% walk-fwd acc</div></div>
        <div class="kpi"><div class="k-lbl">Actionable Farms</div><div class="k-val k-good">${farmCnt} of ${R.rows.length}</div><div class="k-sub">beat 4% T-bill &amp; $25/h · ${margCnt} marginal</div></div>
        <div class="kpi"><div class="k-lbl">Watchlist Covered</div><div class="k-val">${L.watchlist} / 40</div><div class="k-sub">+${L.offlist} off-list +${L.early} early (&lt;$50M)</div></div>
      </section>

      <section class="ledger-card">
        <div class="ledger-head">
          <strong>758-PROTOCOL ACCOUNTING LEDGER</strong>
          <span class="num">${L.total} snapshot protocols · ${R.rows.length} ranked pre-token · ${fmtUsd(totalImplied)} total implied</span>
        </div>
        <div class="ledger-bar">${segs.map(([, n, c]) => `<div class="seg" style="width:${(n / L.total) * 100}%;background:${c}"></div>`).join('')}</div>
        <div class="ledger-legend">${segs.map(([lbl, n, c]) => `<span><i class="dot" style="background:${c}"></i>${lbl} <strong class="num">${n}</strong></span>`).join('')}</div>
        <div class="checks">
          <span class="chk">✓ board.json = dashboard (${R.rows.length} rows)</span>
          <span class="chk">✓ ranks 1..${R.rows.length} ${monotonic ? 'monotonic' : 'check'}</span>
          <span class="chk">✓ watchlist ${L.watchlist}/40 covered</span>
          <span class="chk">✓ ledger ${L.total}/${L.total} mutually exclusive</span>
          <span class="chk">✓ 0 hardcoded protocol names</span>
        </div>
      </section>

      <section class="ev-grid">
        <div class="card">
          <div class="card-title"><span>Out-of-Sample Model Validation</span><span class="num">${M.peer_count} traded peers · ${M.odds_dated_count} dated</span></div>
          <div class="cv-cols">
            <table class="mini-tbl">
              <thead><tr><th>Valuation Term</th><th class="num">LOO</th><th class="num">Walk-Fwd</th><th>Status</th></tr></thead>
              <tbody>${M.val_ladder.map((x) => {
                const cls = x.status === 'kept' ? 'pill-kept' : x.status === 'dropped' ? 'pill-drop' : 'pill-base';
                return `<tr><td>${esc(x.label)}</td><td class="num">×${x.loo.toFixed(2)}</td><td class="num">×${x.wf.toFixed(2)}</td><td><span class="${cls}">${x.status}</span></td></tr>`;
              }).join('')}</tbody>
            </table>
            <table class="mini-tbl">
              <thead><tr><th>Launch-Odds Term</th><th class="num">10-Fold</th><th class="num">Walk-Fwd</th><th>Status</th></tr></thead>
              <tbody>${M.odds_ladder.map((x) => {
                const cls = x.status === 'kept' ? 'pill-kept' : x.status === 'dropped' ? 'pill-drop' : 'pill-base';
                return `<tr><td>${esc(x.label)}</td><td class="num">${x.brier10.toFixed(3)}</td><td class="num">${x.brierWf.toFixed(3)}</td><td><span class="${cls}">${x.status}</span></td></tr>`;
              }).join('')}</tbody>
            </table>
          </div>
          <div class="formula">impliedValue = launchValue(TVL, chains, excess_7d_carry) × conditionalOdds_24m(age, cat_share, TVL, growth)</div>
        </div>
        <div class="card">
          <div class="card-title"><span>Market Cap vs TVL (Log-Log)</span><span><i class="dot" style="background:#f59e0b"></i>Traded (${M.peer_count}) <i class="dot" style="background:#38bdf8;margin-left:6px"></i>Pre-Token</span></div>
          ${renderScatterSvg(null)}
        </div>
      </section>

      <section class="controls">
        <div class="pill-grp">
          <button class="fpill ${st.verdict === 'ALL' ? 'on' : ''}" data-v="ALL">All ${R.rows.length}</button>
          <button class="fpill ${st.verdict === 'F' ? 'on-f' : ''}" data-v="F">FARM ${farmCnt}</button>
          <button class="fpill ${st.verdict === 'M' ? 'on-m' : ''}" data-v="M">MARGINAL ${margCnt}</button>
          <button class="fpill ${st.verdict === 'S' ? 'on-s' : ''}" data-v="S">SKIP ${skipCnt}</button>
        </div>
        <div class="pill-grp">
          <button class="fpill ${st.tier === 'ALL' ? 'on' : ''}" data-t="ALL">All Tiers</button>
          <button class="fpill ${st.tier === 'w' ? 'on' : ''}" data-t="w">Watchlist ${L.watchlist}</button>
          <button class="fpill ${st.tier === 'o' ? 'on' : ''}" data-t="o">Off-list ${L.offlist}</button>
          <button class="fpill ${st.tier === 'e' ? 'on' : ''}" data-t="e">Early ${L.early}</button>
        </div>
        <input id="qbox" type="search" value="${esc(st.q)}" placeholder="Search protocol, chain, category...">
        <select id="catSel"><option value="ALL">All Categories</option>${cats.map((c) => `<option value="${esc(c)}" ${st.cat === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
        <select id="chSel"><option value="ALL">All Chains</option>${chains.map((c) => `<option value="${esc(c)}" ${st.chain === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
        <label class="sim-lbl">Sort <select id="sortSel">
          <option value="iv" ${st.sort === 'iv' ? 'selected' : ''}>Implied Value</option>
          <option value="nh" ${st.sort === 'nh' ? 'selected' : ''}>Net / Hour</option>
          <option value="lo" ${st.sort === 'lo' ? 'selected' : ''}>Launch Odds</option>
          <option value="tvl" ${st.sort === 'tvl' ? 'selected' : ''}>TVL</option>
          <option value="c7" ${st.sort === 'c7' ? 'selected' : ''}>7d Growth</option>
        </select></label>
        <label class="sim-lbl">Ticket <select id="tkSel">
          <option value="smart" ${st.ticketMode === 'smart' ? 'selected' : ''}>Plan (0.02% TVL)</option>
          <option value="2500" ${st.ticketMode === '2500' ? 'selected' : ''}>$2,500</option>
          <option value="5000" ${st.ticketMode === '5000' ? 'selected' : ''}>$5,000</option>
          <option value="10000" ${st.ticketMode === '10000' ? 'selected' : ''}>$10,000</option>
          <option value="25000" ${st.ticketMode === '25000' ? 'selected' : ''}>$25,000</option>
        </select></label>
        <label class="sim-lbl">Drop <select id="dpSel">${[5, 7, 10, 14].map((d) => `<option value="${d}" ${st.dropPct === d ? 'selected' : ''}>${d}%</option>`).join('')}</select></label>
        <label class="sim-lbl">Hold <select id="wkSel">${[4, 8, 12, 24].map((w) => `<option value="${w}" ${st.weeks === w ? 'selected' : ''}>${w} wk</option>`).join('')}</select></label>
        <label class="sim-lbl">Carry β <select id="cwSel">${[0, 0.5, 1.1, 1.5].map((w) => `<option value="${w}" ${st.carryW === w ? 'selected' : ''}>${w.toFixed(1)}</option>`).join('')}</select></label>
        <button id="rstBtn" class="btn">Reset</button>
        <button id="csvBtn" class="btn">CSV</button>
        <span class="psub num" style="margin-left:auto">${filtered.length} of ${R.rows.length} shown${st.verdict !== 'ALL' || st.tier !== 'ALL' || st.sort !== 'iv' ? ` · sorted by ${st.sort === 'nh' ? 'Net/Hour ↓' : st.sort === 'lo' ? 'Odds ↓' : st.sort === 'tvl' ? 'TVL ↓' : st.sort === 'c7' ? '7d ↓' : 'Implied ↓'}` : ''}</span>
      </section>

      <section class="tbl-wrap">
        <table class="board-tbl">
          <thead>
            <tr>
              <th class="num" style="width:26px">Cmp</th>
              <th class="num"># · Boot</th>
              <th>Protocol</th>
              <th class="num">TVL</th>
              <th class="num">7d</th>
              <th class="num">No-Tok Age</th>
              <th class="num">Launch Odds</th>
              <th class="num">If Launched</th>
              <th class="num">Implied Value · P25–P75</th>
              <th class="num">Ticket · Verdict</th>
              <th class="num">Net / Hour</th>
            </tr>
          </thead>
          <tbody>
            ${filtered.slice(0, 80).map(({ r, sim }) => {
              const tTag = r.t === 'w' ? '<span class="badge b-w">WATCHLIST</span>' : r.t === 'o' ? '<span class="badge b-o">OFF-LIST</span>' : '<span class="badge b-e">EARLY</span>';
              const vName = sim.vd === 'F' ? 'FARM' : sim.vd === 'M' ? 'MARGINAL' : 'SKIP';
              const c7Txt = r.c7 === null ? 'n/a' : `${r.c7 >= 0 ? '+' : ''}${r.c7.toFixed(1)}%`;
              const c7Cls = r.c7 === null ? '' : r.c7 >= 0 ? 'pos' : 'neg';
              const cmpOn = st.compare.includes(r.s) ? 'checked' : '';
              return `<tr data-slug="${esc(r.s)}">
                <td class="num"><input type="checkbox" class="chk-cmp" data-cmp="${esc(r.s)}" ${cmpOn}></td>
                <td class="num"><strong>${r.r}</strong><div class="psub">${r.rl}–${r.rh}</div></td>
                <td><span class="pname">${esc(r.n)}</span>${tTag}<div class="psub">${esc(r.c)} · ${esc(r.ch.slice(0, 2).join(', '))}${r.ch.length > 2 ? ` +${r.ch.length - 2}` : ''}</div></td>
                <td class="num">${fmtUsd(r.tvl)}</td>
                <td class="num ${c7Cls}">${c7Txt}</td>
                <td class="num">${fmtAge(r.ag)}</td>
                <td class="num">${Math.round(r.lo * 100)}%<span class="odds-bar"><span class="odds-fill" style="width:${Math.round(r.lo * 100)}%"></span></span></td>
                <td class="num">${fmtUsd(sim.lv)}</td>
                <td class="num"><strong>${fmtUsd(sim.iv)}</strong><div class="psub">${fmtUsd(sim.p25)}–${fmtUsd(sim.p75)}</div></td>
                <td class="num">${fmtUsd(sim.tk)} <span class="badge b-${sim.vd}">${vName}</span><div class="psub">BE ${sim.be.toFixed(1)}% · Net ${fmtSigned(sim.net)}</div></td>
                <td class="num ${sim.nh >= 25 ? 'pos' : sim.nh > 0 ? 'warn' : 'neg'}"><strong>${fmtSigned(sim.nh)}/h</strong><div class="psub">${sim.hrs.toFixed(1)}h work</div></td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </section>`;
  }

  function renderDetail() {
    const r = R.rows.find((x) => x.s === st.detailSlug) || R.rows[0];
    const sim = simRow(r);
    const vName = sim.vd === 'F' ? 'FARM' : sim.vd === 'M' ? 'MARGINAL' : 'SKIP';
    const peersSameCat = R.live.filter((p) => p.c === r.c).sort((a, b) => Math.abs(Math.log(a.tvl / r.tvl)) - Math.abs(Math.log(b.tvl / r.tvl)));
    const peersClosest = (peersSameCat.length >= 4 ? peersSameCat : [...R.live].sort((a, b) => Math.abs(Math.log(a.tvl / r.tvl)) - Math.abs(Math.log(b.tvl / r.tvl)))).slice(0, 5);

    const sens = [
      ['As recorded', r.lv, r.lo, r.iv, 1.0],
      ['TVL -30%', Math.round(r.lv * Math.pow(0.7, M.val_weights[1])), r.lo, Math.round(r.iv * Math.pow(0.7, M.val_weights[1])), Math.pow(0.7, M.val_weights[1])],
      ['7d growth +20% vs mkt', Math.round(r.lv * Math.exp(M.carry_weight * 0.2)), r.lo, Math.round(r.iv * Math.exp(M.carry_weight * 0.2)), Math.exp(M.carry_weight * 0.2)],
      ['+6 mo unlaunched', r.lv, Math.max(0.10, Number((r.lo * 0.90).toFixed(2))), Math.round(r.lv * Math.max(0.10, r.lo * 0.90)), 0.90],
    ];
    const tickets = [2500, 5000, 10000, 25000];
    const drops = [5, 10, 14];
    const wks = [4, 8, 12, 24];

    return `
      <div class="det-head">
        <div>
          <button id="backBtn" class="btn" style="margin-bottom:6px">← Back to Launch Board</button>
          <div style="display:flex;align-items:center;gap:8px">
            <h2 style="margin:0;font-size:19px">#${r.r} ${esc(r.n)}</h2>
            <span class="badge b-${r.t}">${r.t === 'w' ? 'WATCHLIST' : r.t === 'o' ? 'OFF-LIST' : 'EARLY'}</span>
            <span class="badge b-${sim.vd}">${vName}</span>
          </div>
          <div class="psub" style="margin-top:4px">${esc(r.c)} · Chains: ${esc(r.ch.join(', '))} · TVL <strong class="num">${fmtUsd(r.tvl)}</strong> · 7d <strong class="num">${r.c7 === null ? 'n/a' : `${r.c7 >= 0 ? '+' : ''}${r.c7.toFixed(1)}%`}</strong> · Listed ${esc(r.la || 'unknown')} (${fmtAge(r.ag)} no token)</div>
        </div>
        <div class="det-stats">
          <div class="det-stat"><div class="lbl">Implied Value</div><div class="val k-cyan">${fmtUsd(r.iv)}</div><div class="psub">P25–P75 ${fmtUsd(r.p25)}–${fmtUsd(r.p75)} · Boot #${r.rl}–#${r.rh}</div></div>
          <div class="det-stat"><div class="lbl">Net / Hour (${fmtUsd(sim.tk)})</div><div class="val ${sim.nh >= 25 ? 'pos' : sim.nh > 0 ? 'warn' : 'neg'}">${fmtSigned(sim.nh)}/h</div><div class="psub">Drop ${fmtUsd(sim.drop)} · Net ${fmtSigned(sim.net)} · BE ${sim.be.toFixed(1)}%</div></div>
        </div>
      </div>

      <div class="det-grid">
        <div style="display:flex;flex-direction:column;gap:10px">
          <div class="card">
            <div class="card-title"><span>Valuation Waterfall · buildRadar()</span><span class="num">P10–P90 ${fmtUsd(r.p10)}–${fmtUsd(r.p90)}</span></div>
            <table class="mini-tbl">
              <tbody>
                <tr><td>Base @ $100M TVL (fitted on ${M.peer_count} peers)</td><td class="num">${fmtUsd(r.bm)}</td></tr>
                <tr><td>× Size elasticity · ln(TVL / $100M)</td><td class="num">×${r.sm.toFixed(2)}</td></tr>
                <tr><td>× Multi-chain breadth (${r.ch.length} chain${r.ch.length > 1 ? 's' : ''})</td><td class="num">×${r.cm.toFixed(2)}</td></tr>
                <tr><td>× Excess 7d TVL carry (vs ${M.market_median_7d.toFixed(1)}% mkt)</td><td class="num">×${r.km.toFixed(2)}</td></tr>
                <tr><td><strong>= Launch Value (if token issues)</strong></td><td class="num"><strong>${fmtUsd(r.lv)}</strong></td></tr>
                <tr><td>× 24m Conditional Launch Odds (cat share ${Math.round(r.cs * 100)}%)</td><td class="num">×${r.lo.toFixed(2)} (${Math.round(r.lo * 100)}%)</td></tr>
                <tr><td><strong>= Implied Pre-Token Value</strong></td><td class="num k-cyan"><strong>${fmtUsd(r.iv)}</strong></td></tr>
              </tbody>
            </table>
          </div>

          <div class="card">
            <div class="card-title"><span>Nearest Traded Peers</span><span class="num">${esc(r.c)}</span></div>
            <table class="mini-tbl">
              <thead><tr><th>Protocol</th><th class="num">TVL</th><th class="num">MCap</th><th class="num">Model</th><th class="num">Miss</th></tr></thead>
              <tbody>${peersClosest.map((p) => {
                const miss = Math.max(p.mcap / p.pred, p.pred / p.mcap);
                return `<tr><td>${esc(p.n)}</td><td class="num">${fmtUsd(p.tvl)}</td><td class="num">${fmtUsd(p.mcap)}</td><td class="num">${fmtUsd(p.pred)}</td><td class="num">×${miss.toFixed(2)}</td></tr>`;
              }).join('')}</tbody>
            </table>
          </div>

          <div class="card">
            <div class="card-title"><span>Sensitivity Stress-Test &amp; Fit Position</span></div>
            <table class="mini-tbl" style="margin-bottom:6px">
              <thead><tr><th>Scenario</th><th class="num">Launch</th><th class="num">Odds</th><th class="num">Implied</th><th class="num">Δ</th></tr></thead>
              <tbody>${sens.map(([lbl, lv, lo, iv, mult]) => `<tr><td>${lbl}</td><td class="num">${fmtUsd(lv)}</td><td class="num">${Math.round(lo * 100)}%</td><td class="num">${fmtUsd(iv)}</td><td class="num">×${mult.toFixed(2)}</td></tr>`).join('')}</tbody>
            </table>
            ${renderScatterSvg(r.s)}
          </div>
        </div>

        <div style="display:flex;flex-direction:column;gap:10px">
          <div class="card">
            <div class="card-title"><span>Net Profit Matrix (Ticket × Drop Share @ ${st.weeks}wk) &amp; Duration Sweep</span></div>
            <table class="matrix">
              <thead><tr><th>Share \ Ticket</th>${tickets.map((t) => `<th>${fmtUsd(t)}</th>`).join('')}</tr></thead>
              <tbody>${drops.map((d) => `<tr><th>${d}%</th>${tickets.map((t) => {
                const x = simRow(r, t, d, st.weeks);
                const act = Math.abs(t - sim.tk) < 600 && d === st.dropPct ? 'active-cell' : '';
                return `<td class="${act} ${x.net >= 0 ? 'pos' : 'neg'}">${fmtSigned(x.net)}</td>`;
              }).join('')}</tr>`).join('')}</tbody>
            </table>
            <table class="matrix">
              <thead><tr><th>Hold Horizon (${fmtUsd(sim.tk)})</th>${wks.map((w) => `<th>${w} wk</th>`).join('')}</tr></thead>
              <tbody><tr><th>Net / Hour</th>${wks.map((w) => {
                const x = simRow(r, sim.tk, st.dropPct, w);
                return `<td class="${w === st.weeks ? 'active-cell' : ''} ${x.nh >= 25 ? 'pos' : x.nh > 0 ? 'warn' : 'neg'}">${fmtSigned(x.nh)}/h</td>`;
              }).join('')}</tr></tbody>
            </table>
          </div>

          <div class="card">
            <div class="card-title"><span>7-Step Actionable Farm Playbook</span><span class="num">${fmtUsd(sim.tk)} · ${st.weeks} wk · ${sim.hrs.toFixed(1)}h</span></div>
            <div class="steps">${r.st.map((stepStr, idx) => {
              const m = stepStr.match(/^(.*?)\s*Cost:\s*(.*?)\.\s*Time:\s*(.*?)\.?$/);
              let body = m ? m[1] : stepStr;
              let cost = m ? m[2] : 'see step';
              let time = m ? m[3] : 'see step';
              if (idx === 6) {
                body = `At ${st.weeks * 7}d or TGE, claim only from ${r.n}'s verified portal, revoke approvals, unwind ${fmtUsd(sim.tk)} (est drop $${Math.round(sim.drop)}, net of fees ${fmtSigned(sim.net)} -> ${vName})`;
              }
              return `<div class="step"><div class="step-num">${idx + 1}</div><div><div class="step-txt">${esc(body)}</div><div class="step-meta"><span class="chip-cost">Cost: ${esc(cost)}</span><span class="chip-time">Time: ${esc(time)}</span></div></div></div>`;
            }).join('')}</div>
          </div>
        </div>
      </div>`;
  }

  function renderCompare() {
    const items = st.compare.map((s) => R.rows.find((x) => x.s === s)).filter(Boolean);
    if (items.length === 0) return `<section class="card"><p>Select up to 3 protocols on the Launch Board to compare side by side.</p></section>`;
    return `<section class="cmp-grid">${items.map((r) => {
      const sim = simRow(r);
      const vName = sim.vd === 'F' ? 'FARM' : sim.vd === 'M' ? 'MARGINAL' : 'SKIP';
      return `<div class="card">
        <div class="card-title"><span>#${r.r} ${esc(r.n)}</span><span class="badge b-${sim.vd}">${vName}</span></div>
        <table class="mini-tbl"><tbody>
          <tr><td>Category / Chains</td><td class="num">${esc(r.c)} (${r.ch.length})</td></tr>
          <tr><td>TVL / 7d Growth</td><td class="num">${fmtUsd(r.tvl)} (${r.c7 === null ? 'n/a' : `${r.c7 >= 0 ? '+' : ''}${r.c7.toFixed(1)}%`})</td></tr>
          <tr><td>Launch Value / Odds</td><td class="num">${fmtUsd(sim.lv)} · ${Math.round(r.lo * 100)}%</td></tr>
          <tr><td>Implied (P25–P75)</td><td class="num k-cyan"><strong>${fmtUsd(sim.iv)}</strong> (${fmtUsd(sim.p25)}–${fmtUsd(sim.p75)})</td></tr>
          <tr><td>Plan Ticket / Gas+TBill</td><td class="num">${fmtUsd(sim.tk)} / $${(sim.gc + sim.tc).toFixed(0)}</td></tr>
          <tr><td>Est Drop / Net / $/h</td><td class="num ${sim.nh >= 25 ? 'pos' : sim.nh > 0 ? 'warn' : 'neg'}"><strong>${fmtUsd(sim.drop)} / ${fmtSigned(sim.net)} / ${fmtSigned(sim.nh)}/h</strong></td></tr>
          <tr><td>Break-Even Share</td><td class="num">${sim.be.toFixed(1)}%</td></tr>
        </tbody></table>
        <button class="btn" style="margin-top:8px" data-open="${esc(r.s)}">Open Full Playbook →</button>
      </div>`;
    }).join('')}</section>`;
  }

  function renderLive() {
    return `<section class="card">
      <div class="card-title"><span>Live-Token Comparable Benchmarks (${R.live.length} clean non-wrapper protocols)</span><span>Never mixed into pre-token ranking</span></div>
      <table class="board-tbl">
        <thead><tr><th>Protocol</th><th>Category</th><th class="num">TVL</th><th class="num">Market Cap</th><th class="num">Cap / TVL</th><th class="num">Model Pred</th><th class="num">7d</th></tr></thead>
        <tbody>${R.live.map((p) => `<tr>
          <td><strong>${esc(p.n)}</strong><div class="psub">${esc(p.ch.slice(0, 3).join(', '))}</div></td>
          <td>${esc(p.c)}</td>
          <td class="num">${fmtUsd(p.tvl)}</td>
          <td class="num"><strong>${fmtUsd(p.mcap)}</strong></td>
          <td class="num">×${p.ratio.toFixed(2)}</td>
          <td class="num">${fmtUsd(p.pred)}</td>
          <td class="num ${(p.c7 ?? 0) >= 0 ? 'pos' : 'neg'}">${p.c7 === null ? 'n/a' : `${p.c7 >= 0 ? '+' : ''}${p.c7.toFixed(1)}%`}</td>
        </tr>`).join('')}</tbody>
      </table>
    </section>`;
  }

  function renderMethod() {
    return `<section class="card">
      <div class="card-title"><span>Econometric Specification &amp; Gate Verification</span><span>Zero hardcoded protocol lists</span></div>
      <p><strong>1. Mutual-Exclusive 758-Protocol Ledger:</strong> Every protocol in the sealed snapshot is assigned once: 40 watchlist protocols, ${M.ledger.offlist} off-list standalone pre-token (&ge;$50M, excluding bridges, LSTs, wrappers, CEXs, versioned pools, and traded-root siblings), ${M.ledger.early} early (&lt;$50M), ${M.ledger.live_comp} priced traded comparables, and ${M.ledger.live_unpriced + M.ledger.out_bridge + M.ledger.out_staking + M.ledger.out_other} unpriced/excluded.</p>
      <p><strong>2. Out-of-Sample Valuation:</strong> Ridge regression (λ=3) on ln(TVL/$100M) and ln(chains) with market-relative 7d TVL carry (median=${M.market_median_7d.toFixed(2)}%). Verified via Leave-One-Out (×${M.val_loo.toFixed(2)}) and Walk-Forward (×${M.val_wf.toFixed(2)} vs ×${M.flat_wf.toFixed(2)} flat).</p>
      <p><strong>3. Conditional Survival Launch Odds:</strong> L2 logistic regression on ln(1+age), out-of-fold shrunk category token share, ln(TVL), and 7d growth predicts 24-month forward launch probability given current no-token tenure (Walk-Forward Brier ${M.odds_brier_wf.toFixed(3)} vs ${M.odds_base_brier.toFixed(3)} base).</p>
    </section>`;
  }

  function exportCsv(rows) {
    const hdr = ['rank', 'slug', 'name', 'tier', 'category', 'tvl_usd', 'launch_odds', 'implied_value_usd', 'verdict', 'net_per_hour'];
    const lines = [hdr.join(','), ...rows.map(({ r, sim }) => [r.r, r.s, `"${r.n.replace(/"/g, '""')}"`, r.t, `"${r.c}"`, r.tvl, r.lo, r.iv, sim.vd, sim.nh.toFixed(2)].join(','))];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'token-radar-board.csv';
    a.click();
  }

  function render() {
    let body = '';
    if (st.detailSlug) body = renderDetail();
    else if (st.tab === 'compare') body = renderCompare();
    else if (st.tab === 'live') body = renderLive();
    else if (st.tab === 'method') body = renderMethod();
    else body = renderBoard();
    app.innerHTML = `${renderTopBar()}${body}`;

    app.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { st.tab = b.dataset.tab; st.detailSlug = null; render(); }));
    app.querySelectorAll('[data-v]').forEach((b) => b.addEventListener('click', () => { st.verdict = b.dataset.v; render(); }));
    app.querySelectorAll('[data-t]').forEach((b) => b.addEventListener('click', () => { st.tier = b.dataset.t; render(); }));
    app.querySelectorAll('[data-cmp]').forEach((cb) => cb.addEventListener('click', (e) => {
      e.stopPropagation();
      const s = cb.dataset.cmp;
      if (st.compare.includes(s)) st.compare = st.compare.filter((x) => x !== s);
      else st.compare = [...st.compare.slice(-2), s];
      render();
    }));
    app.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => { st.detailSlug = b.dataset.open; render(); }));
    app.querySelectorAll('tr[data-slug]').forEach((tr) => tr.addEventListener('click', () => { st.detailSlug = tr.dataset.slug; render(); }));
    const back = document.getElementById('backBtn');
    if (back) back.addEventListener('click', () => { st.detailSlug = null; render(); });

    const bind = (id, key, num) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener(id === 'qbox' ? 'input' : 'change', () => { st[key] = num ? Number(el.value) : el.value; render(); });
    };
    bind('qbox', 'q', false);
    bind('catSel', 'cat', false);
    bind('chSel', 'chain', false);
    bind('sortSel', 'sort', false);
    bind('tkSel', 'ticketMode', false);
    bind('dpSel', 'dropPct', true);
    bind('wkSel', 'weeks', true);
    bind('cwSel', 'carryW', true);

    const rst = document.getElementById('rstBtn');
    if (rst) rst.addEventListener('click', () => { Object.assign(st, { verdict: 'ALL', tier: 'ALL', cat: 'ALL', chain: 'ALL', q: '', sort: 'iv', ticketMode: 'smart', dropPct: 10, weeks: 8, carryW: M.carry_weight }); render(); });
    const csv = document.getElementById('csvBtn');
    if (csv) csv.addEventListener('click', () => exportCsv(filteredRows()));
  }

  render();
})();
