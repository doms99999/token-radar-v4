/* Launch Radar v4 dashboard. All data comes from data.js (window.RADAR); nothing is fetched.
   The detail view's recompute() re-runs the model's arithmetic in the browser from the published
   fit, so any number the page states can be checked against the code that states it. */
(function () {
  'use strict';
  var R = window.RADAR;
  if (!R) {
    document.getElementById('meta-line').textContent = 'data.js did not load — the dashboard needs its dataset beside it.';
    return;
  }

  /* ---------- formatting ---------- */
  function money(n) {
    if (n === null || n === undefined) return '—';
    var abs = Math.abs(n);
    if (abs >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (abs >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (abs >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n).toLocaleString('en-US');
  }
  function money2(n) {
    return (n < 0 ? '-$' : '$') + Math.abs(n).toFixed(2);
  }
  function money0(n) { return '$' + Math.round(n).toLocaleString('en-US'); }
  function pct(n) { return (n * 100).toFixed(1) + '%'; }
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function el(id) { return document.getElementById(id); }
  function ageLabel(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days < 365) return Math.round(days / 30) + ' mo';
    return (days / 365).toFixed(1) + ' yr';
  }
  function verdictBadge(v) {
    return '<span class="verdict ' + esc(v) + '">' + esc(v) + '</span>';
  }

  /* ---------- state ---------- */
  var pins = {};
  try { pins = JSON.parse(localStorage.getItem('launch-radar-pins') || '{}'); } catch (e) { pins = {}; }
  function savePins() { try { localStorage.setItem('launch-radar-pins', JSON.stringify(pins)); } catch (e) {} }
  var compare = []; // up to 3 slugs
  var state = { q: '', cat: '', chain: '', verdict: '', watch: false, pinnedOnly: false, sort: 'value' };
  var detailSlug = null;

  /* ---------- model arithmetic, re-run in the browser ---------- */
  var GAS = { Ethereum: 4.5, Solana: 0.02, 'BNB Chain': 0.2, BSC: 0.2, Binance: 0.2, Avalanche: 0.25, Polygon: 0.02, Arbitrum: 0.12, Base: 0.05, Optimism: 0.08, 'zkSync Era': 0.1, Linea: 0.08, Scroll: 0.08, Mantle: 0.05, Blast: 0.05, Mode: 0.05, Taiko: 0.08, Sonic: 0.05, Fantom: 0.05, Gnosis: 0.02, Celo: 0.02, Tron: 0.3, TON: 0.05, Sui: 0.02, Aptos: 0.02, Near: 0.02, Cosmos: 0.05, Bitcoin: 1.5, Hyperliquid: 0.05, 'Hyperliquid L1': 0.05, Monad: 0.05, Plasma: 0.05, Berachain: 0.08, Tempo: 0.05, Ink: 0.05, BOB: 0.08, 'World Chain': 0.05, Unichain: 0.05, Sei: 0.03, Movement: 0.03, Fuel: 0.05, Starknet: 0.1, Manta: 0.05, Zircuit: 0.05, Corn: 0.08, Eclipse: 0.02, Soon: 0.02 };
  var GAS_DEFAULT = 0.4;
  function gasFor(chain) { return GAS[chain] === undefined ? GAS_DEFAULT : GAS[chain]; }
  function cheapestChain(chains) {
    var best = chains[0] || 'Ethereum';
    for (var i = 0; i < chains.length; i++) if (gasFor(chains[i]) < gasFor(best)) best = chains[i];
    return best;
  }
  function capitalFor(tvl) {
    if (tvl >= 5e9) return 500;
    if (tvl >= 1e9) return 250;
    if (tvl >= 25e7) return 150;
    if (tvl >= 5e7) return 100;
    if (tvl >= 1e7) return 50;
    return 25;
  }
  function weeksFor(age) {
    if (age === null || age === undefined) return 8;
    if (age < 180) return 10;
    if (age < 540) return 8;
    return 6;
  }
  function farmersFor(fitted) { return Math.min(200000, Math.max(5000, Math.round(fitted / 2500))); }
  var COMMUNITY_SHARE = 0.05;
  var EFFORT_USD_PER_HOUR = 5;
  function growthBucket(change) {
    var g = change === null || change === undefined ? 0 : change;
    if (g < -10) return 0;
    if (g < 0) return 1;
    if (g < 10) return 2;
    return 3;
  }
  function termValue(term, row) {
    if (term === 'growth') {
      var g = row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d;
      return Math.min(1.5, Math.max(-1.5, g / 100));
    }
    if (term === 'age') return Math.log(1 + ((row.age_days === null || row.age_days === undefined ? R.fit.median_age : row.age_days) / 365));
    if (term === 'chains') return Math.log(1 + row.chains.length);
    return 0;
  }
  function recompute(row, communityShare, effortRate) {
    var coefMap = {};
    R.fit.coef.forEach(function (c) { coefMap[c.term] = c.value; });
    var line = Math.exp(R.fit.intercept + R.fit.slope * Math.log(row.tvl_usd));
    var termSum = 0;
    Object.keys(coefMap).forEach(function (t) { termSum += coefMap[t] * termValue(t, row); });
    var clamp = Math.log(3);
    var termAdj = Math.exp(Math.min(clamp, Math.max(-clamp, termSum)));
    var catFactor = R.fit.category_factor[row.category || 'Uncategorized'] || 1;
    var growthFactor = R.fit.growth_adjustment[growthBucket(row.change_7d)] || 1;
    var fdv = line * termAdj * catFactor * growthFactor;
    var odds = row.model.launch_odds;
    var entry = cheapestChain(row.chains);
    var gas = gasFor(entry);
    var weeks = weeksFor(row.age_days);
    var fees = 2 * gas + weeks * 2 * gas;
    var others = row.chains.filter(function (c) { return c !== entry; });
    if (others.length > 0) fees += 2.5 + gasFor(cheapestChain(others));
    var effort = Math.round((1 + weeks * 0.34) * 100) / 100;
    var total = Math.round((fees + effort * effortRate) * 100) / 100;
    var capitalFloor = Math.max(Math.ceil((20 * gas) / 5) * 5, Math.ceil((2 * total) / 5) * 5);
    var capital = Math.max(capitalFor(row.tvl_usd), capitalFloor);
    var farmers = farmersFor(fdv);
    var share = Math.round(((fdv * communityShare) / farmers) * 100) / 100;
    var value = Math.round(share * odds * 100) / 100;
    var ratio = total > 0 ? Math.round((value / total) * 100) / 100 : 0;
    var verdict = ratio >= 3 ? 'strong' : ratio >= 1 ? 'worthwhile' : 'thin';
    var breakeven = odds > 0 ? Math.round((total * farmers) / (communityShare * odds)) : 0;
    return {
      fdv: Math.round(fdv), implied: Math.max(1, Math.round(fdv * odds)), termAdj: termAdj,
      catFactor: catFactor, growthFactor: growthFactor, odds: odds,
      capital: capital, weeks: weeks, entry: entry, total: total, share: share,
      value: value, ratio: ratio, verdict: verdict, effort: effort,
      usdPerHour: Math.round(((value - total) / effort) * 100) / 100,
      breakeven: breakeven, farmers: farmers
    };
  }

  /* ---------- header ---------- */
  function renderHeader() {
    el('meta-line').textContent = 'Snapshot ' + R.as_of + ' · source ' + R.source + ' · floor ' + money0(R.floor_usd) + ' TVL · model ' + R.model_version;
    var verdicts = { strong: 0, worthwhile: 0, thin: 0 };
    R.rows.forEach(function (r) { verdicts[r.farm.verdict]++; });
    el('masthead-stats').innerHTML =
      '<div class="stat"><b>' + R.rows.length + '</b><span>ranked pre-token</span></div>' +
      '<div class="stat"><b>' + R.accounting.tokened + '</b><span>tokened (training set)</span></div>' +
      '<div class="stat"><b>' + money(R.rows[0].implied_value_usd) + '</b><span>top implied value</span></div>' +
      '<div class="stat"><b>' + verdicts.strong + ' / ' + verdicts.worthwhile + ' / ' + verdicts.thin + '</b><span>strong / worthwhile / thin</span></div>';
    el('foot-line').textContent = 'Snapshot ' + R.as_of + ' · ' + R.accounting.total + ' protocols: ' + R.accounting.tokened + ' tokened, ' + R.rows.length + ' ranked, ' + Object.values(R.accounting.aside).reduce(function (a, b) { return a + b; }, 0) + ' set aside (' + Object.entries(R.accounting.aside).map(function (kv) { return kv[1] + ' ' + kv[0]; }).join(', ') + '). Model ' + R.model_version + ' · five-fold median error ' + (R.fit.validation_median_ape * 100).toFixed(1) + '% · within 2× ' + R.fit.validation_within_2x_pct + '% · conformal coverage ' + R.fit.conformal_coverage_pct + '%.';
  }

  /* ---------- board ---------- */
  function filteredRows() {
    var q = state.q.trim().toLowerCase();
    var rows = R.rows.filter(function (r) {
      if (q && r.name.toLowerCase().indexOf(q) === -1 && r.slug.toLowerCase().indexOf(q) === -1) return false;
      if (state.cat && (r.category || 'Uncategorized') !== state.cat) return false;
      if (state.chain && r.chains.indexOf(state.chain) === -1) return false;
      if (state.verdict && r.farm.verdict !== state.verdict) return false;
      if (state.watch && !r.on_watchlist) return false;
      if (state.pinnedOnly && !pins[r.slug]) return false;
      return true;
    });
    var sorts = {
      value: function (a, b) { return b.implied_value_usd - a.implied_value_usd; },
      tvl: function (a, b) { return b.tvl_usd - a.tvl_usd; },
      odds: function (a, b) { return b.model.launch_odds - a.model.launch_odds; },
      ratio: function (a, b) { return b.farm.ratio - a.farm.ratio; },
      name: function (a, b) { return a.name < b.name ? -1 : 1; }
    };
    return rows.sort(sorts[state.sort] || sorts.value);
  }
  function renderBoard() {
    var rows = filteredRows();
    el('count-line').textContent = rows.length + ' of ' + R.rows.length + ' protocols' + (compare.length ? ' · ' + compare.length + ' selected for compare' : '') + (Object.keys(pins).length ? ' · ' + Object.keys(pins).length + ' pinned' : '');
    el('board-body').innerHTML = rows.map(function (r) {
      var chg = r.change_7d === null ? '—' : (r.change_7d >= 0 ? '+' : '') + r.change_7d.toFixed(1) + '%';
      var chgCls = r.change_7d === null ? '' : (r.change_7d >= 0 ? 'delta-up' : 'delta-down');
      return '<tr class="clickable' + (pins[r.slug] ? ' pinned-row' : '') + '" data-slug="' + esc(r.slug) + '">' +
        '<td class="num">' + r.rank + '</td>' +
        '<td class="name-cell"><b>' + esc(r.name) + '</b><span class="sub">' + esc(r.category || 'Uncategorized') + ' · ' + r.chains.map(esc).join(', ') + ' · ' + ageLabel(r.age_days) + (r.on_watchlist ? '<span class="badge-watch">WATCHLIST</span>' : '') + '</span></td>' +
        '<td class="num"><b>' + money(r.implied_value_usd) + '</b></td>' +
        '<td class="num">' + money(r.model.fitted_fdv_usd) + '</td>' +
        '<td class="num">' + pct(r.model.launch_odds) + '</td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num ' + chgCls + '">' + chg + '</td>' +
        '<td>' + verdictBadge(r.farm.verdict) + ' <span class="small">' + r.farm.ratio.toFixed(1) + '×</span></td>' +
        '<td><button class="pin-btn' + (pins[r.slug] ? ' pinned' : '') + '" data-pin="' + esc(r.slug) + '" title="Pin this protocol" aria-label="Pin ' + esc(r.name) + '">' + (pins[r.slug] ? '★' : '☆') + '</button> ' +
        '<input type="checkbox" data-compare="' + esc(r.slug) + '"' + (compare.indexOf(r.slug) !== -1 ? ' checked' : '') + ' title="Select for compare" aria-label="Select ' + esc(r.name) + ' for compare"></td>' +
        '</tr>';
    }).join('');
    renderCompareBar();
  }
  function renderCompareBar() {
    var bar = el('compare-bar');
    if (!bar) return;
    if (compare.length === 0) { bar.className = 'compare-bar'; bar.innerHTML = ''; return; }
    var names = compare.map(function (s) { var r = R.rows.find(function (x) { return x.slug === s; }); return r ? r.name : s; });
    bar.className = 'compare-bar show';
    bar.innerHTML = '<b>Compare (' + compare.length + '/3):</b> ' +
      names.map(function (n) { return '<span class="chip">' + esc(n) + '</span>'; }).join('') +
      ' <button id="compare-go" type="button" ' + (compare.length < 2 ? 'disabled' : '') + '>Compare side by side</button>' +
      ' <button id="compare-clear" type="button">Clear</button>';
    el('compare-go').addEventListener('click', function () { if (compare.length >= 2) openCompare(); });
    el('compare-clear').addEventListener('click', function () { compare = []; renderBoard(); });
  }

  /* ---------- live view ---------- */
  function renderLive() {
    el('live-body').innerHTML = R.live.map(function (r) {
      var chg = r.change_7d === null ? '—' : (r.change_7d >= 0 ? '+' : '') + r.change_7d.toFixed(1) + '%';
      var chgCls = r.change_7d === null ? '' : (r.change_7d >= 0 ? 'delta-up' : 'delta-down');
      return '<tr><td class="name-cell"><b>' + esc(r.name) + '</b><span class="sub">' + esc(r.category || 'Uncategorized') + ' · ' + r.chains.map(esc).join(', ') + '</span></td>' +
        '<td class="num">' + (r.mcap_usd === null ? '—' : money(r.mcap_usd)) + '</td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num">' + (r.mcap_tvl === null ? '—' : r.mcap_tvl.toFixed(2) + '×') + '</td>' +
        '<td class="num ' + chgCls + '">' + chg + '</td></tr>';
    }).join('');
  }

  /* ---------- model & ledger view ---------- */
  function renderModel() {
    var f = R.fit, L = R.ledger;
    el('fit-summary').innerHTML = '<dl class="kv">' +
      '<dt>Training set</dt><dd>' + f.train_size + ' tokened protocols with a market cap</dd>' +
      '<dt>Pricing line</dt><dd>log value = ' + f.intercept.toFixed(4) + ' + ' + f.slope.toFixed(4) + ' × log TVL' + (f.coef.length ? ' + terms below' : '') + '</dd>' +
      '<dt>Reference multiple</dt><dd>' + f.reference_multiple.toFixed(2) + '× at $100M TVL, before category and growth factors</dd>' +
      '<dt>Median age (stand-in)</dt><dd>' + f.median_age + ' days, used when a protocol has no listing date</dd>' +
      '<dt>Term clamp</dt><dd>each admitted term moves a price by at most ×0.33 to ×3.00</dd>' +
      '<dt>Global launch rate</dt><dd>' + pct(f.global_launch_rate) + ' of protocols in the snapshot are tokened</dd>' +
      '</dl>';
    el('terms-list').innerHTML = f.coef.length
      ? '<ul>' + f.coef.map(function (c) {
          var label = (L.terms_adopted.find(function (t) { return t.label.toLowerCase().indexOf(c.term) !== -1; }) || {}).label || c.term;
          return '<li><strong>' + esc(label) + '</strong> — coefficient ' + c.value.toFixed(4) + '</li>';
        }).join('') + '</ul>'
      : '<p>No extra term passed both held-out tests; the board is the plain log-log line with category and growth factors.</p>';
    el('audit-body').innerHTML = L.term_audit.map(function (a) {
      return '<tr><td>' + esc(a.label) + '</td>' +
        '<td class="num">' + (a.base_ape * 100).toFixed(2) + '%</td>' +
        '<td class="num">' + (a.tested_ape * 100).toFixed(2) + '%</td>' +
        '<td class="num ' + (a.delta_pct < 0 ? 'delta-up' : 'delta-down') + '">' + (a.delta_pct > 0 ? '+' : '') + a.delta_pct.toFixed(2) + '%</td>' +
        '<td class="num">' + (a.temporal_base_ape * 100).toFixed(2) + '%</td>' +
        '<td class="num">' + (a.temporal_tested_ape * 100).toFixed(2) + '%</td>' +
        '<td class="num ' + (a.temporal_delta_pct < 0 ? 'delta-up' : 'delta-down') + '">' + (a.temporal_delta_pct > 0 ? '+' : '') + a.temporal_delta_pct.toFixed(2) + '%</td>' +
        '<td>' + (a.adopted ? '<strong>Yes</strong>' : 'No') + ' <span class="small">' + esc(a.note) + '</span></td></tr>';
    }).join('');
    el('cat-body').innerHTML = L.categories.map(function (c) {
      return '<tr><td>' + esc(c.category) + '</td><td class="num">' + c.factor.toFixed(2) + '×</td><td class="num">' + c.train_n + '</td></tr>';
    }).join('');
    el('growth-body').innerHTML = L.growth.map(function (g) {
      return '<tr><td>' + esc(g.label) + '</td><td class="num">' + (L.growth_factors_active ? g.factor.toFixed(2) + '×' : 'off — growth is a fitted term') + '</td><td class="num">' + g.train_n + '</td></tr>';
    }).join('');
    el('age-body').innerHTML = L.age_odds.map(function (a) {
      return '<tr><td>' + esc(a.label) + '</td><td class="num">' + a.n + '</td><td class="num">' + a.tokened + '</td><td class="num">' + a.survival.toFixed(3) + '</td><td class="num">' + a.multiplier.toFixed(2) + '×</td></tr>';
    }).join('');
    var v = L.validation;
    function splitRow(label, s) {
      return '<tr><td>' + label + '</td><td class="num">' + (s.median_ape * 100).toFixed(2) + '%</td><td class="num">' + s.median_mult_miss.toFixed(2) + '×</td><td class="num">' + s.within_2x_pct + '%</td><td class="num">' + s.tested + '</td></tr>';
    }
    el('validation-body').innerHTML = '<div class="table-wrap"><table><thead><tr><th>Pass</th><th class="num">Median error</th><th class="num">Typical miss</th><th class="num">Within 2×</th><th class="num">Tested</th></tr></thead><tbody>' +
      splitRow('Slug-hash half split', v.half) + splitRow('Five-fold cross-validation', v.fivefold) +
      splitRow('Older half → newer half', v.temporal) + splitRow('Leave-one-category-out', v.category_holdout) +
      '</tbody></table></div><p class="small">Typical miss (five-fold): a held-out protocol lands within ' + v.typical_miss_factor.toFixed(2) + '× of its market value, half the time. The headline number is the five-fold pass, because it prices every training protocol out-of-fold.</p>';
    el('interval-body').innerHTML = '<dl class="kv"><dt>Band</dt><dd>' + esc(L.interval.coverage) + '</dd>' +
      '<dt>Realised coverage</dt><dd>' + L.interval.realized_coverage_pct + '% of held-out anchors inside their band (target 80%)</dd>' +
      '<dt>Global band</dt><dd>×' + L.interval.global_low_mult.toFixed(2) + ' to ×' + L.interval.global_high_mult.toFixed(2) + ' around the fitted value, before per-category shrinkage</dd></dl>';
    el('checks-list').innerHTML = L.self_checks.map(function (c) { return '<li>' + esc(c) + '</li>'; }).join('');
    el('anchors-body').innerHTML = L.anchors.map(function (a) {
      var ratio = a.fitted_fdv_usd > 0 ? (a.actual_mcap_usd / a.fitted_fdv_usd) : 0;
      return '<tr><td class="name-cell"><b>' + esc(a.name) + '</b><span class="sub">' + esc(a.slug) + '</span></td>' +
        '<td class="num">' + money(a.tvl_usd) + '</td><td class="num">' + money(a.actual_mcap_usd) + '</td>' +
        '<td class="num">' + money(a.fitted_fdv_usd) + '</td><td class="num">' + ratio.toFixed(2) + '×</td></tr>';
    }).join('');
  }

  /* ---------- detail view ---------- */
  function openDetail(slug) {
    var row = R.rows.find(function (r) { return r.slug === slug; });
    if (!row) return;
    detailSlug = slug;
    document.querySelectorAll('.view').forEach(function (v) { v.classList.remove('active'); });
    var d = el('detail');
    d.hidden = false;
    renderDetail(row);
    d.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (location.hash !== '#/protocol/' + slug) history.replaceState(null, '', '#/protocol/' + slug);
  }
  function closeDetail() {
    detailSlug = null;
    el('detail').hidden = true;
    document.querySelectorAll('.view').forEach(function (v) { v.classList.remove('active'); });
    var active = document.querySelector('.tab.active');
    el('view-' + (active ? active.dataset.view : 'board')).classList.add('active');
    history.replaceState(null, '', location.pathname + location.search);
  }
  function renderDetail(row) {
    var rc = recompute(row, COMMUNITY_SHARE, EFFORT_USD_PER_HOUR);
    var same = Math.abs(rc.fdv - row.model.fitted_fdv_usd) <= Math.max(2, row.model.fitted_fdv_usd * 0.001) &&
      Math.abs(rc.implied - row.implied_value_usd) <= Math.max(2, row.implied_value_usd * 0.001);
    var chg = row.change_7d === null ? 'unrecorded' : (row.change_7d >= 0 ? '+' : '') + row.change_7d.toFixed(1) + '%';
    var body = '<h2>' + esc(row.name) + ' <span class="small">rank #' + row.rank + ' · ' + esc(row.category || 'Uncategorized') + ' · ' + row.chains.map(esc).join(', ') + '</span></h2>' +
      '<p><strong>Implied value ' + money(row.implied_value_usd) + '</strong> — fitted value ' + money(row.model.fitted_fdv_usd) +
      ' (range ' + money(row.model.value_low_usd) + ' – ' + money(row.model.value_high_usd) + ') × launch odds ' + pct(row.model.launch_odds) + '. ' +
      'TVL ' + money(row.tvl_usd) + ' · 7-day change ' + chg + ' · age ' + ageLabel(row.age_days) + '.' +
      (row.on_watchlist ? ' On the watchlist.' : '') + ' ' + (same ? 'The browser recompute below agrees with the published numbers.' : 'Note: the browser recompute below differs from the published numbers — see the sandbox.') + '</p>' +
      '<div class="detail-tabs" role="tablist" aria-label="Detail tabs">' +
      '<button data-pane="overview" class="active" role="tab" aria-selected="true">Overview</button>' +
      '<button data-pane="model" role="tab" aria-selected="false">Model</button>' +
      '<button data-pane="farm" role="tab" aria-selected="false">Farm plan</button>' +
      '</div>' +
      '<div class="detail-pane active" data-pane="overview">' +
      '<dl class="kv">' +
      '<dt>Implied value</dt><dd>' + money(row.implied_value_usd) + '</dd>' +
      '<dt>Fitted launch value</dt><dd>' + money(row.model.fitted_fdv_usd) + ' (80% band ' + money(row.model.value_low_usd) + ' – ' + money(row.model.value_high_usd) + ')</dd>' +
      '<dt>Launch odds</dt><dd>' + pct(row.model.launch_odds) + '</dd>' +
      '<dt>TVL</dt><dd>' + money(row.tvl_usd) + ' · 7-day change ' + chg + '</dd>' +
      '<dt>Age</dt><dd>' + ageLabel(row.age_days) + (row.listed_at ? ' (listed ' + esc(row.listed_at) + ')' : '') + '</dd>' +
      '<dt>Farm verdict</dt><dd>' + verdictBadge(row.farm.verdict) + ' ' + row.farm.ratio.toFixed(1) + '× its cost · ' + money2(row.farm.expected_value_usd) + ' expected value · ' + money2(row.farm.usd_per_hour) + ' per hour</dd>' +
      '<dt>Plan</dt><dd>' + row.farm.weeks + ' weeks at ' + money0(row.farm.capital_usd) + ' via ' + esc(row.farm.entry_chain) + ', all-in cost ' + money2(row.farm.total_cost_usd) + '</dd>' +
      '</dl>' +
      '<div class="sandbox"><h3>What-if sandbox</h3>' +
      '<p class="small">Re-price this protocol live from the published fit. The sliders change only the two stated assumptions — the community share of a launch and the price of the farmer\'s time — and the recompute runs the same arithmetic the model used.</p>' +
      '<label>Community share: <span id="sb-share-val">5.0%</span><input id="sb-share" type="range" min="1" max="15" step="0.5" value="5"></label>' +
      '<label>Effort rate: $<span id="sb-effort-val">5</span>/hour<input id="sb-effort" type="range" min="0" max="20" step="1" value="5"></label>' +
      '<p class="sandbox-out" id="sb-out"></p></div>' +
      '</div>' +
      '<div class="detail-pane" data-pane="model">' +
      '<dl class="kv">' +
      '<dt>Size multiple</dt><dd>' + row.model.size_multiple.toFixed(2) + '× — the pricing line at this TVL, before factors</dd>' +
      '<dt>Category factor</dt><dd>' + row.model.category_factor.toFixed(2) + '× (' + esc(row.category || 'Uncategorized') + ', shrunk by sample size)</dd>' +
      '<dt>Term adjustment</dt><dd>' + row.model.term_adjustment.toFixed(2) + '× — the admitted terms, clamped to ×0.33–×3.00</dd>' +
      '<dt>Growth adjustment</dt><dd>' + row.model.growth_adjustment.toFixed(2) + '× — weekly change ' + chg + '</dd>' +
      '<dt>Fitted value</dt><dd>' + money(row.model.fitted_fdv_usd) + ' = ' + money(row.tvl_usd) + ' × ' + row.model.size_multiple.toFixed(2) + ' × ' + row.model.category_factor.toFixed(2) + ' × ' + row.model.term_adjustment.toFixed(2) + ' × ' + row.model.growth_adjustment.toFixed(2) + '</dd>' +
      '<dt>Launch odds</dt><dd>' + pct(row.model.launch_odds) + ' — category tokened share × survival factor at this age</dd>' +
      '<dt>Implied value</dt><dd>' + money(row.implied_value_usd) + ' = fitted value × launch odds</dd>' +
      '<dt>Value range</dt><dd>' + money(row.model.value_low_usd) + ' – ' + money(row.model.value_high_usd) + ' (80% split-conformal band)</dd>' +
      '<dt>Browser recompute</dt><dd id="recompute-line">fitted ' + money(rc.fdv) + ' · implied ' + money(rc.implied) + ' · ' + (same ? 'agrees with the published numbers' : 'DIFFERS from the published numbers') + '</dd>' +
      '</dl></div>' +
      '<div class="detail-pane" data-pane="farm">' +
      '<p>Farm plan for <strong>' + esc(row.name) + '</strong>: ' + row.farm.weeks + ' weeks at ' + money0(row.farm.capital_usd) + ' via ' + esc(row.farm.entry_chain) + '. All-in cost ' + money2(row.farm.total_cost_usd) + ' (fees plus ' + row.farm.effort_hours + ' hours at $5/hour). Expected share ' + money2(row.farm.expected_share_usd) + ' of the community allocation, weighted by ' + pct(row.model.launch_odds) + ' launch odds to ' + money2(row.farm.expected_value_usd) + ' — ' + row.farm.ratio.toFixed(1) + '× the cost, ' + money2(row.farm.usd_per_hour) + ' per hour. Break-even at a ' + money(row.farm.breakeven_fdv_usd) + ' launch. Verdict: ' + verdictBadge(row.farm.verdict) + '.</p>' +
      '<ol class="steps">' + row.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>' +
      '<p class="small">Assumptions: community share 5% of the launch · farmer crowd ' + rc.farmers.toLocaleString('en-US') + ' wallets (fitted value ÷ $2,500, floored at 5,000, capped at 200,000) · gas per the per-chain table, routed through the cheapest chain.</p>' +
      '</div>';
    el('detail-body').innerHTML = body;
    el('detail-body').querySelectorAll('.detail-tabs button').forEach(function (btn) {
      btn.addEventListener('click', function () {
        el('detail-body').querySelectorAll('.detail-tabs button').forEach(function (b) { b.classList.remove('active'); b.setAttribute('aria-selected', 'false'); });
        btn.classList.add('active'); btn.setAttribute('aria-selected', 'true');
        el('detail-body').querySelectorAll('.detail-pane').forEach(function (p) { p.classList.toggle('active', p.dataset.pane === btn.dataset.pane); });
      });
    });
    var share = el('sb-share'), effort = el('sb-effort');
    function updateSandbox() {
      var s = parseFloat(share.value) / 100, e = parseFloat(effort.value);
      el('sb-share-val').textContent = parseFloat(share.value).toFixed(1) + '%';
      el('sb-effort-val').textContent = effort.value;
      var r = recompute(row, s, e);
      el('sb-out').innerHTML = 'At a ' + (s * 100).toFixed(1) + '% community share and $' + e + '/hour: expected share ' + money2(r.share) +
        ' · odds-weighted value ' + money2(r.value) + ' · all-in cost ' + money2(r.total) + ' · ratio ' + r.ratio.toFixed(2) + '× · ' +
        money2(r.usdPerHour) + ' per hour · break-even at a ' + money(r.breakeven) + ' launch · verdict <strong>' + r.verdict + '</strong>.' +
        (Math.abs(r.fdv - row.model.fitted_fdv_usd) <= Math.max(2, row.model.fitted_fdv_usd * 0.001) ? ' (fitted value unchanged — the sliders only re-price the farm plan)' : '');
    }
    share.addEventListener('input', updateSandbox);
    effort.addEventListener('input', updateSandbox);
    updateSandbox();
  }

  /* ---------- compare view ---------- */
  function openCompare() {
    var rows = compare.map(function (s) { return R.rows.find(function (r) { return r.slug === s; }); }).filter(Boolean);
    detailSlug = null;
    document.querySelectorAll('.view').forEach(function (v) { v.classList.remove('active'); });
    var d = el('detail');
    d.hidden = false;
    var fields = [
      ['Implied value', function (r) { return money(r.implied_value_usd); }],
      ['Fitted value', function (r) { return money(r.model.fitted_fdv_usd); }],
      ['Value range', function (r) { return money(r.model.value_low_usd) + ' – ' + money(r.model.value_high_usd); }],
      ['Launch odds', function (r) { return pct(r.model.launch_odds); }],
      ['TVL', function (r) { return money(r.tvl_usd); }],
      ['7-day change', function (r) { return r.change_7d === null ? '—' : (r.change_7d >= 0 ? '+' : '') + r.change_7d.toFixed(1) + '%'; }],
      ['Age', function (r) { return ageLabel(r.age_days); }],
      ['Category', function (r) { return r.category || 'Uncategorized'; }],
      ['Chains', function (r) { return r.chains.length > 4 ? r.chains.slice(0, 4).join(', ') + ' +' + (r.chains.length - 4) + ' more' : r.chains.join(', '); }],
      ['Farm verdict', function (r) { return r.farm.verdict + ' (' + r.farm.ratio.toFixed(1) + '×)'; }],
      ['Farm plan', function (r) { return r.farm.weeks + ' weeks · ' + money0(r.farm.capital_usd) + ' · ' + r.farm.entry_chain; }],
      ['All-in cost', function (r) { return money2(r.farm.total_cost_usd); }],
      ['Expected value', function (r) { return money2(r.farm.expected_value_usd); }],
      ['Per hour', function (r) { return money2(r.farm.usd_per_hour); }],
      ['Break-even launch', function (r) { return money(r.farm.breakeven_fdv_usd); }]
    ];
    el('detail-body').innerHTML = '<h2>Compare — ' + rows.length + ' protocols side by side</h2>' +
      '<p class="small">Ranked by implied value. Click a protocol name to open its detail view.</p>' +
      '<div class="table-wrap"><table class="compare-table"><thead><tr><th></th>' +
      rows.map(function (r) { return '<th><a href="#/protocol/' + esc(r.slug) + '">' + esc(r.name) + '</a><br><span class="small">rank #' + r.rank + '</span></th>'; }).join('') +
      '</tr></thead><tbody>' +
      fields.map(function (f) {
        return '<tr><td><strong>' + f[0] + '</strong></td>' + rows.map(function (r) { return '<td class="num">' + f[1](r) + '</td>'; }).join('') + '</tr>';
      }).join('') + '</tbody></table></div>';
    d.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ---------- CSV export ---------- */
  function exportCSV() {
    var rows = filteredRows();
    var head = ['rank', 'slug', 'name', 'category', 'chains', 'tvl_usd', 'change_7d', 'age_days', 'implied_value_usd', 'fitted_fdv_usd', 'value_low_usd', 'value_high_usd', 'launch_odds', 'farm_verdict', 'farm_ratio', 'farm_capital_usd', 'farm_weeks', 'entry_chain', 'farm_total_cost_usd', 'expected_value_usd', 'usd_per_hour', 'breakeven_fdv_usd'];
    function q(v) {
      var s = v === null || v === undefined ? '' : String(v);
      return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }
    var lines = [head.join(',')].concat(rows.map(function (r) {
      return [r.rank, r.slug, r.name, r.category || '', r.chains.join('|'), r.tvl_usd, r.change_7d === null ? '' : r.change_7d,
        r.age_days === null ? '' : r.age_days, r.implied_value_usd, r.model.fitted_fdv_usd, r.model.value_low_usd, r.model.value_high_usd,
        r.model.launch_odds, r.farm.verdict, r.farm.ratio, r.farm.capital_usd, r.farm.weeks, r.farm.entry_chain,
        r.farm.total_cost_usd, r.farm.expected_value_usd, r.farm.usd_per_hour, r.farm.breakeven_fdv_usd].map(q).join(',');
    }));
    var blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'launch-radar-board-' + R.as_of + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }

  /* ---------- filters & events ---------- */
  function fillFilterOptions() {
    var cats = [...new Set(R.rows.map(function (r) { return r.category || 'Uncategorized'; }))].sort();
    el('f-cat').innerHTML = '<option value="">All categories</option>' + cats.map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('');
    var chains = [...new Set(R.rows.flatMap(function (r) { return r.chains; }))].sort();
    el('f-chain').innerHTML = '<option value="">All chains</option>' + chains.map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('');
  }
  function bindEvents() {
    document.querySelectorAll('.tab').forEach(function (tab) {
      tab.addEventListener('click', function () {
        document.querySelectorAll('.tab').forEach(function (t) { t.classList.remove('active'); t.setAttribute('aria-selected', 'false'); });
        tab.classList.add('active'); tab.setAttribute('aria-selected', 'true');
        closeDetail();
        document.querySelectorAll('.view').forEach(function (v) { v.classList.remove('active'); });
        el('view-' + tab.dataset.view).classList.add('active');
      });
    });
    el('q').addEventListener('input', function (e) { state.q = e.target.value; renderBoard(); });
    el('f-cat').addEventListener('change', function (e) { state.cat = e.target.value; renderBoard(); });
    el('f-chain').addEventListener('change', function (e) { state.chain = e.target.value; renderBoard(); });
    el('f-verdict').addEventListener('change', function (e) { state.verdict = e.target.value; renderBoard(); });
    el('f-watch').addEventListener('change', function (e) { state.watch = e.target.checked; renderBoard(); });
    el('f-pin').addEventListener('change', function (e) { state.pinnedOnly = e.target.checked; renderBoard(); });
    el('sort').addEventListener('change', function (e) { state.sort = e.target.value; renderBoard(); });
    el('export-csv').addEventListener('click', exportCSV);
    el('clear-filters').addEventListener('click', function () {
      state = { q: '', cat: '', chain: '', verdict: '', watch: false, pinnedOnly: false, sort: 'value' };
      el('q').value = ''; el('f-cat').value = ''; el('f-chain').value = ''; el('f-verdict').value = '';
      el('f-watch').checked = false; el('f-pin').checked = false; el('sort').value = 'value';
      renderBoard();
    });
    el('board-body').addEventListener('click', function (e) {
      var pinBtn = e.target.closest('[data-pin]');
      if (pinBtn) {
        e.stopPropagation();
        var slug = pinBtn.dataset.pin;
        if (pins[slug]) delete pins[slug]; else pins[slug] = 1;
        savePins(); renderBoard();
        return;
      }
      var cmp = e.target.closest('[data-compare]');
      if (cmp) {
        e.stopPropagation();
        var s = cmp.dataset.compare;
        var i = compare.indexOf(s);
        if (i !== -1) compare.splice(i, 1);
        else if (compare.length < 3) compare.push(s);
        else { cmp.checked = false; alert('Compare holds at most 3 protocols.'); return; }
        renderBoard();
        return;
      }
      var tr = e.target.closest('tr[data-slug]');
      if (tr) openDetail(tr.dataset.slug);
    });
    el('detail-close').addEventListener('click', closeDetail);
    window.addEventListener('hashchange', function () {
      var m = location.hash.match(/^#\/protocol\/(.+)$/);
      if (m) openDetail(decodeURIComponent(m[1]));
    });
  }

  /* ---------- init ---------- */
  // A compare bar sits above the board; it is created here so the board section stays static HTML.
  var bar = document.createElement('div');
  bar.id = 'compare-bar';
  bar.className = 'compare-bar';
  var controls = document.querySelector('.controls');
  controls.parentNode.insertBefore(bar, controls.nextSibling);
  renderHeader();
  fillFilterOptions();
  renderBoard();
  renderLive();
  renderModel();
  bindEvents();
  var m = location.hash.match(/^#\/protocol\/(.+)$/);
  if (m) openDetail(decodeURIComponent(m[1]));
})();
