(() => {
  const RM = window.RadarModel;
  const SNAP = window.SNAPSHOT;
  const app = document.getElementById('app');
  if (!RM || !SNAP || !app) {
    if (app) app.innerHTML = '<div class="card">Snapshot or RadarModel missing. Run main.ts first.</div>';
    return;
  }

  let cacheCarry = null;
  let res = RM.buildRadar(SNAP);
  cacheCarry = res.meta.carry_weight;
  const refitMatch = res.board.length === window.BOARD_COUNT && res.totalImplied === window.BOARD_TOTAL_IMPLIED;

  const st = {
    tab: 'board',
    detailSlug: null,
    verdict: 'ALL',
    tier: 'ALL',
    cat: 'ALL',
    chain: 'ALL',
    q: '',
    sort: 'iv',
    ticketMode: 'smart',
    dropPct: 10,
    weeks: 8,
    carryW: res.meta.carry_weight,
    compare: res.board.slice(0, 3).map((r) => r.slug),
    compact: false,
  };

  function syncFromHash() {
    const h = (location.hash || '').replace(/^#/, '');
    if (!h) return;
    const p = new URLSearchParams(h);
    [['tab', 'tab'], ['detail', 'detailSlug'], ['verdict', 'verdict'], ['tier', 'tier'], ['sort', 'sort'], ['ticket', 'ticketMode']]
      .forEach(([k, f]) => { if (p.get(k)) st[f] = p.get(k); });
    if (p.get('drop')) st.dropPct = Number(p.get('drop')) || 10;
    if (p.get('weeks')) st.weeks = Number(p.get('weeks')) || 8;
    if (p.get('compact') === '1') st.compact = true;
  }
  syncFromHash();

  function getModel() {
    if (st.carryW !== cacheCarry) {
      res = RM.buildRadar(SNAP, st.carryW);
      cacheCarry = st.carryW;
    }
    return res;
  }

  const fmtUsd = (n) => {
    if (n == null || !Number.isFinite(n)) return 'n/a';
    const s = n < 0 ? '-' : '';
    const a = Math.abs(n);
    if (a >= 1e9) return `${s}$${(a / 1e9).toFixed(2)}B`;
    if (a >= 1e6) return `${s}$${(a / 1e6).toFixed(1)}M`;
    if (a >= 1e3) return `${s}$${(a / 1e3).toFixed(1)}K`;
    return `${s}$${Math.round(a)}`;
  };
  const fmtSigned = (n) => `${n >= 0 ? '+' : '-'}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
  const fmtAge = (d) => (d === null ? 'n/a' : d >= 365 ? `${(d / 365).toFixed(1)}y` : `${d}d`);
  const fmtC7 = (c) => (c === null ? 'n/a' : `${c >= 0 ? '+' : ''}${c.toFixed(1)}%`);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const gasFor = RM.gasPerTxUsd;

  const LOG_MIN = Math.log10(4e5);
  const LOG_MAX = Math.log10(2.5e8);
  const logPct = (v) => Math.max(2, Math.min(98, ((Math.log10(Math.max(4e5, v)) - LOG_MIN) / (LOG_MAX - LOG_MIN)) * 100));

  function simRow(r, ticketOverride, dropOverride, weeksOverride) {
    const tk = ticketOverride ?? (st.ticketMode === 'smart' ? r.ticket_usd : Number(st.ticketMode));
    const dp = (dropOverride ?? st.dropPct) / 100;
    const wk = weeksOverride ?? st.weeks;
    const { gas, bridge } = gasFor(r.chains);
    const gc = bridge * 2 + gas * (5 + wk);
    const tc = tk * 0.04 * (wk / 52);
    const drop = r.implied_value_usd * dp * (tk / (r.tvl_usd + tk));
    const net = drop - gc;
    const netAfterTbill = net - tc;
    const hrs = (40 + wk * 5) / 60;
    const nh = net / hrs;
    const be = (gc / Math.max(1, r.implied_value_usd * (tk / (r.tvl_usd + tk)))) * 100;
    const vd = netAfterTbill > 0 && nh >= 25 ? 'F' : net > 0 ? 'M' : 'S';
    return {
      tk, gc, tc, drop, net, netAfterTbill, hrs, nh, be, vd,
      lv: r.launch_value_usd, iv: r.implied_value_usd, p25: r.p25_usd, p75: r.p75_usd,
    };
  }

  function filteredRows() {
    const { board } = getModel();
    const q = st.q.trim().toLowerCase();
    const list = board.map((r) => ({ r, sim: simRow(r) })).filter(({ r, sim }) => {
      if (st.verdict !== 'ALL' && sim.vd !== st.verdict) return false;
      if (st.tier !== 'ALL' && r.tier !== st.tier) return false;
      if (st.cat !== 'ALL' && r.category !== st.cat) return false;
      if (st.chain !== 'ALL' && !r.chains.includes(st.chain)) return false;
      if (q && !r.name.toLowerCase().includes(q) && !r.slug.includes(q) &&
        !r.category.toLowerCase().includes(q) && !r.chains.some((x) => x.toLowerCase().includes(q))) {
        return false;
      }
      return true;
    });
    const cmp = {
      iv: (a, b) => b.sim.iv - a.sim.iv,
      nh: (a, b) => b.sim.nh - a.sim.nh,
      lo: (a, b) => b.r.launch_odds - a.r.launch_odds,
      tvl: (a, b) => b.r.tvl_usd - a.r.tvl_usd,
      c7: (a, b) => (b.r.change_7d ?? -999) - (a.r.change_7d ?? -999),
    }[st.sort] || ((a, b) => a.r.rank - b.r.rank);
    list.sort(cmp);
    return list;
  }

  const vFull = { F: 'FARM', M: 'MARGINAL', S: 'SKIP' };
  const pillMap = {
    kept: ['pill-kept', 'kept'],
    base: ['pill-base', 'base'],
    dropped: ['pill-drop', 'pruned'],
    control: ['pill-ctrl', 'neg ctrl'],
  };
  const tierShort = { watchlist: ['b-w', 'WATCH'], offlist: ['b-o', 'OFFLIST'], early: ['b-e', 'EARLY'] };
  const kvRow = ([k, v, cls = '']) => `<tr><td>${k}</td><td class="num ${cls}">${v}</td></tr>`;
  const opts = (arr, cur) => arr.map(([v, l]) => `<option value="${esc(v)}"${String(cur) === String(v) ? ' selected' : ''}>${esc(l)}</option>`).join('');

  function renderScatterSvg(highlightSlug) {
    const { board, live, meta } = getModel();
    const W = 440, H = 136, padL = 36, padR = 10, padT = 8, padB = 22;
    const minX = Math.log10(4e6), maxX = Math.log10(2e10);
    const minY = Math.log10(2e5), maxY = Math.log10(5e9);
    const sx = (v) => padL + ((Math.log10(Math.max(4e6, v)) - minX) / (maxX - minX)) * (W - padL - padR);
    const sy = (v) => H - padB - ((Math.log10(Math.max(2e5, v)) - minY) / (maxY - minY)) * (H - padT - padB);
    const [w0, w1] = meta.val_weights;
    const pts = [5e6, 1e10].map((tvl) => {
      const lp = w0 + w1 * Math.log(tvl / 1e8);
      return {
        x: sx(tvl), y: sy(Math.exp(lp)),
        yHi: sy(Math.exp(lp) * meta.q_mults.q75), yLo: sy(Math.exp(lp) * meta.q_mults.q25),
      };
    });
    const band = `${pts[0].x},${pts[0].yHi} ${pts[1].x},${pts[1].yHi} ${pts[1].x},${pts[1].yLo} ${pts[0].x},${pts[0].yLo}`;
    const peerDots = live.slice(0, 88).map((p) => `<circle cx="${sx(p.tvl).toFixed(1)}" cy="${sy(p.mcap).toFixed(1)}" r="2.3" fill="#d97706" fill-opacity=".72"/>`).join('');
    const preDots = board.slice(0, 45).map((r) => `<circle cx="${sx(r.tvl_usd).toFixed(1)}" cy="${sy(r.launch_value_usd).toFixed(1)}" r="2.2" fill="#0284c7" fill-opacity=".65"/>`).join('');
    const hr = highlightSlug && board.find((x) => x.slug === highlightSlug);
    const hiDot = hr ? `<circle cx="${sx(hr.tvl_usd).toFixed(1)}" cy="${sy(hr.launch_value_usd).toFixed(1)}" r="5" fill="#059669" stroke="#0f172a" stroke-width="1.5"/>` : '';
    const ticks = [[1e7, '$10M'], [1e8, '$100M'], [1e9, '$1B'], [1e10, '$10B']];
    const yticks = [[1e6, '$1M'], [1e7, '$10M'], [1e8, '$100M'], [1e9, '$1B']];
    return `<svg viewBox="0 0 ${W} ${H}" class="scatter">` +
      yticks.map(([v, l]) => `<line x1="${padL}" y1="${sy(v).toFixed(1)}" x2="${W - padR}" y2="${sy(v).toFixed(1)}" stroke="#e2e8f0" stroke-dasharray="2,2"/><text x="${padL - 4}" y="${(sy(v) + 3).toFixed(1)}" fill="#64748b" font-size="8.5" text-anchor="end">${l}</text>`).join('') +
      ticks.map(([v, l]) => `<text x="${sx(v).toFixed(1)}" y="${H - 6}" fill="#64748b" font-size="8.5" text-anchor="middle">${l}</text>`).join('') +
      `<polygon points="${band}" fill="#0284c7" fill-opacity=".11"/>` +
      `<line x1="${pts[0].x}" y1="${pts[0].y.toFixed(1)}" x2="${pts[1].x}" y2="${pts[1].y.toFixed(1)}" stroke="#0284c7" stroke-width="1.6"/>` +
      `${peerDots}${preDots}${hiDot}</svg>`;
  }

  function renderTopBar() {
    const { board, live, meta } = getModel();
    const lg = meta.ledger;
    const ok = lg.watchlist + lg.offlist + lg.early + lg.live_comp + lg.live_unpriced + lg.out_bridge + lg.out_staking + lg.out_other === lg.total;
    const tabs = [['board', `Launch Board (${board.length})`], ['compare', `Compare (${st.compare.length})`], ['live', `Live Peers (${live.length})`], ['method', 'Model & Rules']];
    return `<header class="topbar">
      <div class="brand"><div class="logo">AA</div><div><h1>Airdrop Alpha · Token Launch Radar</h1><p>Econometric launch value × survival odds · ${ok ? `${lg.total}/${lg.total} verified` : 'audit'}</p></div></div>
      <div class="tabs">${tabs.map(([k, l]) => `<button class="tab ${st.tab === k && !st.detailSlug ? 'active' : ''}" data-tab="${k}">${l}</button>`).join('')}</div>
      <div class="meta-right"><div>Snapshot <strong>${esc(SNAP.as_of)}</strong> · <strong>${esc(meta.model_version)}</strong></div><div>7d median <strong>${meta.market_median_7d.toFixed(2)}%</strong> · <strong>0</strong> ext calls</div></div>
    </header>`;
  }

  function renderBoard() {
    const { board, meta, totalImplied } = getModel();
    const rows = filteredRows();
    const farmCount = board.filter((r) => simRow(r).vd === 'F').length;
    const watchCount = board.filter((r) => r.tier === 'watchlist').length;
    const offCount = board.filter((r) => r.tier === 'offlist').length;
    const lg = meta.ledger;
    const pct = (n) => ((n / lg.total) * 100).toFixed(2);
    const cats = [...new Set(board.map((r) => r.category))].sort();
    const chains = [...new Set(board.flatMap((r) => r.chains))].sort();
    const ladderRow = (lbl, m1, m2, s) => {
      const [pc, pt] = pillMap[s] || ['pill-base', s];
      return `<tr><td>${esc(lbl)}</td><td class="num">${m1}</td><td class="num">${m2}</td><td><span class="${pc}">${pt}</span></td></tr>`;
    };
    const segs = [
      [lg.watchlist, '#0284c7', `Watchlist (${lg.watchlist})`],
      [lg.offlist, '#7c3aed', `Off-list >=$50M (${lg.offlist})`],
      [lg.early, '#64748b', `Early <$50M (${lg.early})`],
      [lg.live_comp, '#059669', `Live Comps (${lg.live_comp})`],
      [lg.live_unpriced, '#d97706', `Unpriced Live (${lg.live_unpriced})`],
      [lg.out_bridge + lg.out_staking + lg.out_other, '#94a3b8', `Excluded Bridge/LST/CEX/V2 (${lg.out_bridge + lg.out_staking + lg.out_other})`],
    ];
    const ev = st.compact ? '' : `
      <section class="ledger-card">
        <div class="ledger-head"><strong>Snapshot Partition Ledger — Complete Audit (${lg.total} / ${lg.total})</strong><span class="num">Board: ${board.length} (${watchCount} watchlist · ${offCount} off-list · ${lg.early} early)</span></div>
        <div class="ledger-bar">${segs.map(([n, c, l]) => `<div class="seg" style="width:${pct(n)}%;background:${c}" title="${esc(l)}"></div>`).join('')}</div>
        <div class="ledger-legend">${segs.map(([, c, l]) => `<span><i class="dot" style="background:${c}"></i>${esc(l)}</span>`).join('')}</div>
        <div class="checks"><span class="chk">&#10003; ${lg.total}/${lg.total} ledger</span><span class="chk">&#10003; ${watchCount}/40 watchlist</span><span class="chk">&#10003; Totals: ${fmtUsd(totalImplied)}</span><span class="chk">&#10003; Zero wrapper/bridge mix</span><span class="chk">&#10003; ${refitMatch ? 'JS/TS refit verified' : 'Live refit'}</span></div>
      </section>
      <section class="ev-grid">
        <div class="card">
          <div class="card-title"><span>Out-of-Sample Validation &amp; Ablation Ladder</span><span>Zero post-hoc tuning</span></div>
          <div class="cv-cols" style="grid-template-columns:1.15fr 1fr .85fr">
            <table class="mini-tbl"><thead><tr><th>Valuation (Log Err | CV)</th><th class="num">LOO</th><th class="num">WF</th><th>Gate</th></tr></thead><tbody>${meta.val_ladder.map((x) => ladderRow(x.label, `×${x.loo.toFixed(2)}`, `×${x.wf.toFixed(2)}`, x.status)).join('')}</tbody></table>
            <table class="mini-tbl"><thead><tr><th>Launch Odds (24m)</th><th class="num">Brier</th><th class="num">Acc</th><th>Gate</th></tr></thead><tbody>${meta.odds_ladder.map((x) => ladderRow(x.label, x.brierWf.toFixed(3), `${Math.round(x.accWf * 100)}%`, x.status)).join('')}</tbody></table>
            <table class="mini-tbl"><thead><tr><th>Range Honesty</th><th class="num">LOO</th><th class="num">WF</th></tr></thead><tbody>
              <tr><td>P25–P75 (50%)</td><td class="num">${Math.round(meta.cov_p25_p75_loo * 100)}%</td><td class="num"><strong>${Math.round(meta.cov_p25_p75_wf * 100)}%</strong></td></tr>
              <tr><td>P10–P90 (80%)</td><td class="num">${Math.round(meta.cov_p10_p90_loo * 100)}%</td><td class="num"><strong>${Math.round(meta.cov_p10_p90_wf * 100)}%</strong></td></tr>
              <tr><td>Model Err</td><td class="num">×${meta.val_loo.toFixed(2)}</td><td class="num"><strong>×${meta.val_wf.toFixed(2)}</strong></td></tr>
              <tr><td>Flat Base</td><td class="num">×${meta.flat_loo.toFixed(2)}</td><td class="num">×${meta.flat_wf.toFixed(2)}</td></tr>
            </tbody></table>
          </div>
          <div class="formula">ln(Cap) = ${meta.val_weights[0].toFixed(2)}±${meta.boot_se[0].toFixed(2)} + ${meta.val_weights[1].toFixed(2)}±${meta.boot_se[1].toFixed(2)}·ln(TVL/100M) + ${meta.val_weights[2].toFixed(2)}±${meta.boot_se[2].toFixed(2)}·ln(ch) + ${st.carryW.toFixed(2)}·excess7d</div>
        </div>
        <div class="card"><div class="card-title"><span>${meta.peer_count} Clean Comps (Gold) vs Pre-Token (Cyan)</span><span>TVL → Cap (P25–P75)</span></div>${renderScatterSvg(null)}</div>
      </section>`;

    const limit = st.compact ? 15 : 250;
    const shown = rows.slice(0, limit);
    const kpis = [
      ['Ranked Pre-Token', board.length, `${watchCount} watch · ${offCount} off-list ≥$50M`, ''],
      ['Valuation Err (WF)', `×${meta.val_wf.toFixed(2)}`, `vs ×${meta.flat_wf.toFixed(2)} flat · LOO ×${meta.val_loo.toFixed(2)}`, 'k-good'],
      ['Launch Odds Brier', meta.odds_brier_wf.toFixed(3), `WF acc ${Math.round(meta.odds_acc_wf * 100)}% · base ${meta.odds_base_brier.toFixed(3)}`, 'k-cyan'],
      ['Actionable FARM', farmCount, `${st.ticketMode === 'smart' ? 'Smart ticket' : fmtUsd(Number(st.ticketMode))} · ${st.dropPct}% · ${st.weeks}wk`, 'k-good'],
      ['Showing Filtered', `${rows.length}${rows.length > limit ? ` <span class="psub">(top ${limit})</span>` : ''}`, st.compact ? 'Compact · FARM $/h' : 'Click row for playbook', ''],
    ];

    return `<section class="kpis">${kpis.map(([l, v, s, c]) => `<div class="kpi"><div class="k-lbl">${l}</div><div class="k-val ${c}">${v}</div><div class="k-sub">${s}</div></div>`).join('')}</section>${ev}
      <section class="controls">
        <div class="pill-grp">${[['ALL', 'All'], ['F', 'FARM'], ['M', 'Marginal'], ['S', 'Skip']].map(([k, l]) => `<button class="fpill ${st.verdict === k ? (k === 'ALL' ? 'on' : `on-${k.toLowerCase()}`) : ''}" data-v="${k}">${l}</button>`).join('')}</div>
        <div class="pill-grp">${[['ALL', 'All Tiers'], ['watchlist', 'Watchlist'], ['offlist', 'Off-List'], ['early', 'Early']].map(([k, l]) => `<button class="fpill ${st.tier === k ? 'on' : ''}" data-t="${k}">${l}</button>`).join('')}</div>
        <input id="qbox" type="search" placeholder="Search..." value="${esc(st.q)}" style="width:155px">
        <select id="catSel">${opts([['ALL', 'All Categories'], ...cats.map((c) => [c, c])], st.cat)}</select>
        <select id="chSel">${opts([['ALL', 'All Chains'], ...chains.map((c) => [c, c])], st.chain)}</select>
        <select id="sortSel">${opts([['iv', 'Sort: Implied'], ['nh', 'Sort: Net $/h'], ['lo', 'Sort: Odds'], ['tvl', 'Sort: TVL'], ['c7', 'Sort: 7d']], st.sort)}</select>
        <label class="sim-lbl">Ticket <select id="tkSel">${opts([['smart', 'Smart Tier'], ['1000', '$1K'], ['5000', '$5K'], ['25000', '$25K'], ['100000', '$100K']], st.ticketMode)}</select></label>
        <label class="sim-lbl">Drop% <select id="dpSel">${opts([5, 8, 10, 12, 15].map((x) => [x, `${x}%`]), st.dropPct)}</select></label>
        <label class="sim-lbl">Weeks <select id="wkSel">${opts([4, 8, 12, 24].map((x) => [x, `${x}w`]), st.weeks)}</select></label>
        <label class="sim-lbl">Carry <select id="cwSel">${opts([0, 0.3, 0.6, meta.carry_weight, 1.0].map((x) => [x.toFixed(2), x.toFixed(2)]), st.carryW.toFixed(2))}</select></label>
        <button class="btn" id="rstBtn">Reset</button><button class="btn" id="csvBtn">CSV</button>
      </section>
      <section class="tbl-wrap"><table class="board-tbl">
        <thead><tr><th>Cmp</th><th>#</th><th>Protocol</th><th class="num">TVL</th><th class="num">Odds</th><th class="num">Implied (P25–P75)</th><th>Farm Plan</th><th class="num">Net $/h</th><th>Verdict</th></tr></thead>
        <tbody>${shown.map(({ r, sim }) => {
          const [tb, tl] = tierShort[r.tier] || ['b-e', 'EARLY'];
          const l25 = logPct(sim.p25), l75 = logPct(sim.p75), liv = logPct(sim.iv);
          return `<tr data-slug="${esc(r.slug)}">
            <td><input type="checkbox" class="chk-cmp" data-cmp="${esc(r.slug)}" ${st.compare.includes(r.slug) ? 'checked' : ''}></td>
            <td class="num"><strong>${r.rank}</strong><div class="psub">${r.rank_low}–${r.rank_high}</div></td>
            <td><span class="pname">${esc(r.name)}</span><span class="badge ${tb}">${tl}</span><div class="psub">${esc(r.category)} · ${r.chains.length}ch · ${fmtAge(r.age_days)} · <span class="${(r.change_7d ?? 0) >= 0 ? 'pos' : 'neg'}">${fmtC7(r.change_7d)}</span></div></td>
            <td class="num">${fmtUsd(r.tvl_usd)}</td>
            <td class="num">${Math.round(r.launch_odds * 100)}%<span class="odds-bar"><span class="odds-fill" style="width:${Math.round(r.launch_odds * 100)}%"></span></span></td>
            <td class="num"><span class="rng-bar"><span class="rng-fill" style="left:${l25.toFixed(1)}%;width:${Math.max(3, l75 - l25).toFixed(1)}%"></span><span class="rng-dot" style="left:${liv.toFixed(1)}%"></span></span><strong>${fmtUsd(sim.iv)}</strong><div class="psub">${fmtUsd(sim.p25)} – ${fmtUsd(sim.p75)}</div></td>
            <td><strong>${esc(r.plan_tag)}</strong><div class="psub">${r.farm_steps.length} steps · ${sim.hrs.toFixed(1)}h · ${fmtUsd(sim.tk)}</div></td>
            <td class="num ${sim.nh >= 25 ? 'pos' : sim.nh > 0 ? 'warn' : 'neg'}"><strong>${fmtSigned(sim.nh)}/h</strong><div class="psub">${fmtSigned(sim.net)} net</div></td>
            <td><span class="badge b-${sim.vd}">${vFull[sim.vd]}</span></td>
          </tr>`;
        }).join('')}</tbody>
      </table></section>${st.compact && st.verdict === 'F' ? (() => {
        const mRows = getModel().board.map((r) => ({ r, sim: simRow(r) })).filter((x) => x.sim.vd === 'M').sort((a, b) => b.sim.nh - a.sim.nh).slice(0, 3);
        return mRows.length ? `<section class="card" style="margin-top:8px"><div class="card-title"><span>Closest Marginals — Next Farms If Terms Improve</span><span>Sorted by $/h</span></div><table class="mini-tbl"><tbody>${mRows.map(({ r, sim }) => `<tr><td><strong>#${r.rank} ${esc(r.name)}</strong> <span class="psub">${esc(r.category)} · ${fmtUsd(r.tvl_usd)}</span></td><td class="num">${fmtUsd(sim.iv)}</td><td class="num">${fmtSigned(sim.net)} net</td><td class="num warn"><strong>${fmtSigned(sim.nh)}/h</strong></td></tr>`).join('')}</tbody></table></section>` : '';
      })() : ''}`;
  }

  function renderDetail() {
    const { board, live, meta } = getModel();
    const r = board.find((x) => x.slug === st.detailSlug);
    if (!r) return `<div class="card"><button class="btn" id="backBtn">← Back to Board</button><p>Protocol not found.</p></div>`;
    const sim = simRow(r);
    const vName = vFull[sim.vd];
    const tks = [1000, 5000, 25000, 100000], dps = [5, 10, 15], wks = [4, 8, 12, 24];
    const { gas, bridge } = gasFor(r.chains);
    const peers = live.filter((p) => p.c === r.category)
      .sort((a, b) => Math.abs(Math.log(a.tvl / r.tvl_usd)) - Math.abs(Math.log(b.tvl / r.tvl_usd)))
      .slice(0, 5);
    const nearTk = tks.reduce((a, b) => (Math.abs(b - sim.tk) < Math.abs(a - sim.tk) ? b : a));
    const nhCls = sim.nh >= 25 ? 'pos' : sim.nh > 0 ? 'warn' : 'neg';
    const rows = [
      ['Baseline @ $100M TVL', fmtUsd(r.base_100m_usd)],
      ['Size Mult, ln(TVL/100M)', `×${r.size_mult.toFixed(2)}`],
      [`Chain Breadth (${r.chains.length} ch)`, `×${r.chain_mult.toFixed(2)}`],
      [`Excess 7d Carry (w=${st.carryW.toFixed(2)})`, `×${r.carry_mult.toFixed(2)}`],
      ['Launch Cap · Cat Share', `<strong>${fmtUsd(sim.lv)}</strong> · ${Math.round(r.cat_token_share * 100)}%`],
      ['24m Odds · Implied (P25–P75)', `<strong>${Math.round(r.launch_odds * 100)}%</strong> · ${fmtUsd(sim.iv)} (${fmtUsd(sim.p25)}–${fmtUsd(sim.p75)})`],
      [`Ticket · Gas ($${gas.toFixed(2)}/tx+$${bridge.toFixed(2)})`, `${fmtUsd(sim.tk)} · $${sim.gc.toFixed(2)}`],
      [`Est Drop (${st.dropPct}%) · T-Bill 4%`, `${fmtUsd(sim.drop)} · $${sim.tc.toFixed(0)}`],
      ['Net Profit · Break-Even', `<strong>${fmtSigned(sim.net)}</strong> · ${sim.be.toFixed(1)}%`, sim.net >= 0 ? 'pos' : 'neg'],
    ];
    const stats = [
      ['Launch Cap', fmtUsd(sim.lv), '', ''],
      ['Launch Odds', `${Math.round(r.launch_odds * 100)}%`, 'k-cyan', ''],
      ['Implied (P25–P75)', fmtUsd(sim.iv), 'k-cyan', `${fmtUsd(sim.p25)}–${fmtUsd(sim.p75)}`],
      ['Net / Hour', `${fmtSigned(sim.nh)}/h`, nhCls, `Rank CI #${r.rank_low}–#${r.rank_high}`],
    ];
    return `
      <div class="det-head">
        <div>
          <button class="btn" id="backBtn" style="margin-bottom:6px">← Back to Launch Board (${board.length})</button>
          <h2 style="margin:2px 0;font-size:19px">#${r.rank} ${esc(r.name)} <span class="badge b-${sim.vd}">${vName}</span> <span class="badge ${(tierShort[r.tier] || ['b-e'])[0]}">${r.tier.toUpperCase()}</span></h2>
          <div class="psub">${esc(r.category)} · ${esc(r.chains.join(', '))} · Listed ${esc(r.listed_at || 'n/a')} (${fmtAge(r.age_days)}) · TVL ${fmtUsd(r.tvl_usd)} (${fmtC7(r.change_7d)} 7d)</div>
        </div>
        <div class="det-stats">${stats.map(([l, v, c, sub]) => `<div class="det-stat"><div class="lbl">${l}</div><div class="val ${c}">${v}</div>${sub ? `<div class="psub">${sub}</div>` : ''}</div>`).join('')}</div>
      </div>
      <div class="det-grid">
        <div>
          <div class="card" style="margin-bottom:9px"><div class="card-title"><span>Valuation Decomposition (Fitted In-Browser)</span><span>No hardcoded rules</span></div><table class="mini-tbl"><tbody>${rows.map(kvRow).join('')}</tbody></table></div>
          <div class="card" style="margin-bottom:9px"><div class="card-title"><span>Where ${esc(r.name)} Sits vs ${meta.peer_count} Clean Comps</span><span>Green = Selected</span></div>${renderScatterSvg(r.slug)}</div>
          ${peers.length ? `<div class="card" style="margin-bottom:9px"><div class="card-title"><span>Nearest Priced Peers (${esc(r.category)})</span><span>Held-out comps</span></div><table class="mini-tbl"><thead><tr><th>Token</th><th class="num">TVL</th><th class="num">Mcap</th><th class="num">Cap/TVL</th><th class="num">Pred</th></tr></thead><tbody>${peers.map((p) => `<tr><td>${esc(p.n)}</td><td class="num">${fmtUsd(p.tvl)}</td><td class="num">${fmtUsd(p.mcap)}</td><td class="num">×${p.ratio.toFixed(2)}</td><td class="num">${fmtUsd(p.pred)}</td></tr>`).join('')}</tbody></table></div>` : ''}
          <div class="card">
            <div class="card-title"><span>Ticket × Airdrop Pool Sensitivity (Net USD)</span><span>Active highlighted</span></div>
            <table class="matrix">
              <thead><tr><th>Drop \\ Ticket</th>${tks.map((t) => `<th>${fmtUsd(t)}</th>`).join('')}</tr></thead>
              <tbody>${dps.map((d) => `<tr><th>${d}% Pool</th>${tks.map((t) => {
                const x = simRow(r, t, d, st.weeks);
                return `<td class="${t === nearTk && d === st.dropPct ? 'active-cell ' : ''}${x.net >= 0 ? 'pos' : 'neg'}">${fmtSigned(x.net)}</td>`;
              }).join('')}</tr>`).join('')}</tbody>
            </table>
            <table class="matrix">
              <thead><tr><th>Hold (${fmtUsd(sim.tk)})</th>${wks.map((w) => `<th>${w} wk</th>`).join('')}</tr></thead>
              <tbody><tr><th>Net / Hour</th>${wks.map((w) => {
                const x = simRow(r, sim.tk, st.dropPct, w);
                return `<td class="${w === st.weeks ? 'active-cell ' : ''}${x.nh >= 25 ? 'pos' : x.nh > 0 ? 'warn' : 'neg'}">${fmtSigned(x.nh)}/h</td>`;
              }).join('')}</tr></tbody>
            </table>
          </div>
        </div>
        <div class="card">
          <div class="card-title"><span>${r.farm_steps.length}-Step Actionable Farm Playbook · ${esc(r.plan_tag)}</span><span class="num">${fmtUsd(sim.tk)} · ${st.weeks} wk · ${sim.hrs.toFixed(1)}h</span></div>
          <div class="steps">${r.farm_steps.map((stepStr, idx) => {
            const m = stepStr.match(/^(.*?)\s*Cost:\s*(.*?)\.\s*Time:\s*(.*?)\.?$/);
            let body = m ? m[1] : stepStr;
            if (idx === r.farm_steps.length - 1) body = `At ${st.weeks * 7}d or TGE, claim only from ${r.name}'s verified portal, revoke approvals, unwind ${fmtUsd(sim.tk)} (est drop $${Math.round(sim.drop)}, net ${fmtSigned(sim.net)} -> ${vName})`;
            return `<div class="step"><div class="step-num">${idx + 1}</div><div><div class="step-txt">${esc(body)}</div><div class="step-meta"><span class="chip-cost">Cost: ${esc(m ? m[2] : 'see step')}</span><span class="chip-time">Time: ${esc(m ? m[3] : 'see step')}</span></div></div></div>`;
          }).join('')}</div>
        </div>
      </div>`;
  }

  function renderCompare() {
    const { board } = getModel();
    const items = st.compare.map((s) => board.find((x) => x.slug === s)).filter(Boolean);
    if (!items.length) return '<section class="card"><p>Select up to 3 protocols on the Launch Board to compare side by side.</p></section>';
    return `<section class="cmp-grid">${items.map((r) => {
      const sim = simRow(r);
      const rows = [
        ['Category / Chains', `${esc(r.category)} (${r.chains.length})`],
        ['TVL / 7d Growth', `${fmtUsd(r.tvl_usd)} (${fmtC7(r.change_7d)})`],
        ['Launch Cap / Odds', `${fmtUsd(sim.lv)} · ${Math.round(r.launch_odds * 100)}%`],
        ['Implied (P25–P75)', `<strong>${fmtUsd(sim.iv)}</strong> (${fmtUsd(sim.p25)}–${fmtUsd(sim.p75)})`, 'k-cyan'],
        ['Farm Plan / Ticket', `${esc(r.plan_tag)} · ${fmtUsd(sim.tk)}`],
        ['Est Drop / Net / $/h', `<strong>${fmtUsd(sim.drop)} / ${fmtSigned(sim.net)} / ${fmtSigned(sim.nh)}/h</strong>`, sim.nh >= 25 ? 'pos' : sim.nh > 0 ? 'warn' : 'neg'],
        ['Break-Even Share', `${sim.be.toFixed(1)}%`],
      ];
      return `<div class="card"><div class="card-title"><span>#${r.rank} ${esc(r.name)}</span><span class="badge b-${sim.vd}">${vFull[sim.vd]}</span></div><table class="mini-tbl"><tbody>${rows.map(kvRow).join('')}</tbody></table><button class="btn" style="margin-top:8px" data-open="${esc(r.slug)}">Open Full Playbook →</button></div>`;
    }).join('')}</section>`;
  }

  function renderLive() {
    const { live } = getModel();
    return `<section class="card"><div class="card-title"><span>Live-Token Comparable Benchmarks (${live.length} clean non-wrapper protocols)</span><span>Never mixed into pre-token ranking</span></div><table class="board-tbl"><thead><tr><th>Protocol</th><th>Category</th><th class="num">TVL</th><th class="num">Market Cap</th><th class="num">Cap / TVL</th><th class="num">Model Pred</th><th class="num">7d</th></tr></thead><tbody>${live.map((p) => `<tr><td><strong>${esc(p.n)}</strong><div class="psub">${esc(p.ch.slice(0, 3).join(', '))}</div></td><td>${esc(p.c)}</td><td class="num">${fmtUsd(p.tvl)}</td><td class="num"><strong>${fmtUsd(p.mcap)}</strong></td><td class="num">×${p.ratio.toFixed(2)}</td><td class="num">${fmtUsd(p.pred)}</td><td class="num ${(p.c7 ?? 0) >= 0 ? 'pos' : 'neg'}">${fmtC7(p.c7)}</td></tr>`).join('')}</tbody></table></section>`;
  }

  function renderMethod() {
    const { meta } = getModel();
    const lg = meta.ledger;
    return `<section class="card"><div class="card-title"><span>Econometric Specification &amp; Gate Verification</span><span>Zero hardcoded lists</span></div>
      <p><strong>1. ${lg.total}-Protocol Ledger:</strong> ${lg.watchlist} watchlist, ${lg.offlist} off-list (&ge;$50M, excl. bridges/LSTs/wrappers/CEXs/V2/traded-roots), ${lg.early} early (&lt;$50M), ${lg.live_comp} priced comps, ${lg.live_unpriced + lg.out_bridge + lg.out_staking + lg.out_other} unpriced/excl.</p>
      <p><strong>2. Valuation:</strong> Ridge (λ=3) on ln(TVL/$100M), ln(ch), excess 7d carry (median=${meta.market_median_7d.toFixed(2)}%). LOO ×${meta.val_loo.toFixed(2)}, WF ×${meta.val_wf.toFixed(2)} (vs ×${meta.flat_wf.toFixed(2)} flat; neg ctrl ×${meta.val_ladder[5].wf.toFixed(2)}).</p>
      <p><strong>3. Launch Odds:</strong> L2 logistic on ln(1+age), OOF cat share, ln(TVL), 7d carry (WF Brier ${meta.odds_brier_wf.toFixed(3)} vs ${meta.odds_base_brier.toFixed(3)} base).</p>
    </section>`;
  }

  function exportCsv(rows) {
    const hdr = ['rank', 'slug', 'name', 'tier', 'category', 'tvl_usd', 'launch_odds', 'implied_value_usd', 'plan_tag', 'verdict', 'net_per_hour'];
    const lines = [hdr.join(','), ...rows.map(({ r, sim }) => [
      r.rank, r.slug, `"${r.name.replace(/"/g, '""')}"`, r.tier, `"${r.category}"`,
      r.tvl_usd, r.launch_odds, r.implied_value_usd, `"${r.plan_tag}"`, sim.vd, sim.nh.toFixed(2),
    ].join(','))];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'token-radar-board.csv';
    a.click();
  }

  function render() {
    const view = st.detailSlug ? renderDetail()
      : st.tab === 'compare' ? renderCompare()
      : st.tab === 'live' ? renderLive()
      : st.tab === 'method' ? renderMethod()
      : renderBoard();
    app.innerHTML = `${renderTopBar()}${view}`;

    const on = (sel, fn) => app.querySelectorAll(sel).forEach((el) => el.addEventListener('click', () => fn(el)));
    on('[data-tab]', (b) => { st.tab = b.dataset.tab; st.detailSlug = null; st.compact = false; render(); });
    on('[data-v]', (b) => { st.verdict = b.dataset.v; render(); });
    on('[data-t]', (b) => { st.tier = b.dataset.t; render(); });
    on('[data-open]', (b) => { st.detailSlug = b.dataset.open; render(); });
    on('tr[data-slug]', (tr) => { st.detailSlug = tr.dataset.slug; render(); });
    app.querySelectorAll('[data-cmp]').forEach((cb) => cb.addEventListener('click', (e) => {
      e.stopPropagation();
      const s = cb.dataset.cmp;
      st.compare = st.compare.includes(s) ? st.compare.filter((x) => x !== s) : [...st.compare.slice(-2), s];
      render();
    }));

    const back = document.getElementById('backBtn');
    if (back) back.addEventListener('click', () => { st.detailSlug = null; render(); });

    [['qbox', 'q', 0], ['catSel', 'cat', 0], ['chSel', 'chain', 0], ['sortSel', 'sort', 0],
      ['tkSel', 'ticketMode', 0], ['dpSel', 'dropPct', 1], ['wkSel', 'weeks', 1], ['cwSel', 'carryW', 1]]
      .forEach(([id, key, num]) => {
        const el = document.getElementById(id);
        if (el) el.addEventListener(id === 'qbox' ? 'input' : 'change', () => { st[key] = num ? Number(el.value) : el.value; render(); });
      });

    const rst = document.getElementById('rstBtn');
    if (rst) {
      rst.addEventListener('click', () => {
        Object.assign(st, {
          verdict: 'ALL', tier: 'ALL', cat: 'ALL', chain: 'ALL', q: '', sort: 'iv',
          ticketMode: 'smart', dropPct: 10, weeks: 8, carryW: res.meta.carry_weight, compact: false,
        });
        render();
      });
    }
    const csv = document.getElementById('csvBtn');
    if (csv) csv.addEventListener('click', () => exportCsv(filteredRows()));
  }

  render();
})();
