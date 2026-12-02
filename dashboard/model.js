/* Launch Radar model core (launch-radar-6): pricing, launch odds, farm
   plans, browser recompute. main.ts imports it to build the board; the
   page loads it to recompute every number. Gates live in main.ts. */
(function () {
  "use strict";
  var GAS = {};
  ("Ethereum:4.5,Solana:.02,BNB Chain:.2,BSC:.2,Binance:.2,Avalanche:.25,Polygon:.02,Arbitrum:.12,Base:.05,Optimism:.08," +
   "zkSync Era:.1,Linea:.08,Scroll:.08,Mantle:.05,Blast:.05,Mode:.05,Taiko:.08,Sonic:.05,Fantom:.05,Gnosis:.02,Celo:.02," +
   "Tron:.3,TON:.05,Sui:.02,Aptos:.02,Near:.02,Cosmos:.05,Bitcoin:1.5,Hyperliquid:.05,Hyperliquid L1:.05,Monad:.05," +
   "Plasma:.05,Berachain:.08,Tempo:.05,Ink:.05,BOB:.08,World Chain:.05,Unichain:.05,Sei:.03,Movement:.03,Fuel:.05," +
   "Starknet:.1,Manta:.05,Zircuit:.05,Corn:.08,Eclipse:.02,Soon:.02").split(",").forEach(function (kv) {
    var i = kv.lastIndexOf(":"); GAS[kv.slice(0, i)] = +kv.slice(i + 1);
  });
  var TERM_CLAMP = Math.log(3), CAT_CLAMP = Math.log(6), GROWTH_CLAMP = Math.log(1.8);
  var SHARE = .05, EFFORT = 5, TBILL = .04, HORIZON = 730;

  function isNum(x) { return typeof x === "number" && isFinite(x); }
  function r2(x) { return Math.round(x * 100) / 100; }
  function r4(x) { return Math.round(x * 1e4) / 1e4; }
  function r6(x) { return Math.round(x * 1e6) / 1e6; }
  function clamp(x, lo, hi) { return x < lo ? lo : x > hi ? hi : x; }
  function med(list) {
    if (!list.length) return 0;
    var s = list.slice().sort(function (a, b) { return a - b; }), m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }
  function slugHash(s) { var h = 0; for (var i = 0; i < s.length; i++) h += s.charCodeAt(i); return h; }
  function parseDate(s) {
    var m = typeof s === "string" && /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null;
  }
  function fmtDate(ms) {
    var d = new Date(ms), p = function (n) { return (n < 10 ? "0" : "") + n; };
    return d.getUTCFullYear() + "-" + p(d.getUTCMonth() + 1) + "-" + p(d.getUTCDate());
  }
  function groupInt(n) {
    var s = String(Math.abs(Math.round(n))), o = "";
    while (s.length > 3) { o = "," + s.slice(-3) + o; s = s.slice(0, -3); }
    return s + o;
  }
  function fmtMoney(x) {
    var a = Math.abs(x), whole = Math.round(a) === a;
    var body = whole ? groupInt(a) : groupInt(Math.floor(a)) + "." + ("0" + Math.round((a % 1) * 100)).slice(-2);
    return (x < 0 ? "-$" : "$") + body;
  }
  function fmtPct1(x) { return x.toFixed(1) + "%"; }

  /* snapshot */
  function normalizeSnapshot(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("snapshot is not an object");
    if (parseDate(raw.as_of) === null) throw new Error("snapshot as_of missing");
    if (typeof raw.source !== "string") throw new Error("snapshot source missing");
    if (!isNum(raw.floor_usd) || raw.floor_usd <= 0 || Math.round(raw.floor_usd) !== raw.floor_usd)
      throw new Error("snapshot floor_usd missing");
    if (!Array.isArray(raw.protocols)) throw new Error("snapshot protocols missing");
    if (!Array.isArray(raw.watchlist) || raw.watchlist.some(function (s) { return typeof s !== "string"; }))
      throw new Error("snapshot watchlist missing");
    var asOfMs = parseDate(raw.as_of);
    var protocols = raw.protocols.map(function (p) {
      if (!p || typeof p.slug !== "string" || typeof p.name !== "string" || !isNum(p.tvl_usd))
        throw new Error("protocol record malformed");
      var lm = parseDate(p.listed_at);
      return {
        slug: p.slug, name: p.name,
        category: typeof p.category === "string" ? p.category : null,
        chains: Array.isArray(p.chains) ? p.chains.filter(function (c) { return typeof c === "string"; }) : [],
        tvl: p.tvl_usd, change7d: isNum(p.change_7d) ? p.change_7d : null,
        mcap: isNum(p.mcap_usd) ? p.mcap_usd : null,
        listedAt: typeof p.listed_at === "string" ? p.listed_at : null,
        geckoId: typeof p.gecko_id === "string" ? p.gecko_id : null,
        symbol: typeof p.symbol === "string" ? p.symbol : null,
        ageDays: lm === null ? null : Math.max(0, Math.floor((asOfMs - lm) / 864e5)),
        hash: slugHash(p.slug)
      };
    });
    return { asOf: raw.as_of, asOfMs: asOfMs, source: raw.source, floorUsd: raw.floor_usd,
      protocols: protocols, watchlist: raw.watchlist.slice() };
  }
  function isPreToken(p) { return p.mcap === null && p.geckoId === null && p.symbol === null; }
  function catKey(p) { return p.category === null ? "Uncategorized" : p.category; }

  var VERSION_TAIL = /\s[vV]\d+(\.\d+)?$|\s\d+\.\d+$/, WRAPPED = /\b(wrapped|staked|staking)\b/i;
  var STAKED_CATS = { "Liquid Staking": 1, "Liquid Restaking": 1, "Restaked BTC": 1,
    "Canonical Bridge": 1, "Bridge": 1, "Cross Chain Bridge": 1 };
  var EX_HEADS = ["Binance", "Coinbase", "Bybit", "Kraken", "Bitget", "OKX", "Bitfinex", "Gemini"];
  function asideReason(p) {
    if (p.category === "CEX") return "exchange";
    if (VERSION_TAIL.test(p.name)) return "versioned pool";
    if (WRAPPED.test(p.name)) return "wrapped or staked product";
    if (p.category !== null && STAKED_CATS[p.category]) return "staked or bridged product";
    for (var i = 0; i < EX_HEADS.length; i++)
      if (p.name === EX_HEADS[i] || p.name.indexOf(EX_HEADS[i] + " ") === 0) return "exchange product";
    return null;
  }

  /* pricing: log(mcap) on [1, log(tvl), terms]; category factors from
     shrunk median residuals; growth buckets when growth term absent. */
  var TERM_DEFS = [
    { id: "age", label: "log age in years" }, { id: "chains", label: "log chain count" },
    { id: "growth", label: "weekly change" }, { id: "curvature", label: "size curvature" },
    { id: "perchain", label: "log TVL per chain" }, { id: "placebo", label: "placebo (slug scramble)" }
  ];
  function termValue(id, o, center, medAge) {
    if (id === "age") return Math.log(1 + (o.ageDays === null ? medAge : o.ageDays) / 365);
    if (id === "chains") return Math.log(1 + o.chains.length);
    if (id === "growth") return clamp((o.change7d === null ? 0 : o.change7d) / 100, -1.5, 1.5);
    if (id === "curvature") { var d = Math.log(o.tvl) - center.meanLogTvl; return d * d / 10; }
    if (id === "perchain") return Math.log(o.tvl) / Math.max(1, o.chains.length) - center.meanPerChain;
    if (id === "placebo") return ((o.hash * 2654435761) % 2000) / 1000 - 1;
    return 0;
  }
  function solveLinear(A, b) {
    var n = b.length, M = A.map(function (row, i) { return row.concat([b[i]]); }), col, r, c;
    for (col = 0; col < n; col++) {
      var piv = col;
      for (r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
      if (Math.abs(M[piv][col]) < 1e-12) return null;
      var t = M[col]; M[col] = M[piv]; M[piv] = t;
      for (r = 0; r < n; r++) {
        if (r === col) continue;
        var f = M[r][col] / M[col][col];
        for (c = col; c <= n; c++) M[r][c] -= f * M[col][c];
      }
    }
    return M.map(function (row, i) { return row[n] / row[i]; });
  }
  function fitLine(train, termIds, medAge) {
    var center = {
      meanLogTvl: train.reduce(function (s, o) { return s + Math.log(o.tvl); }, 0) / train.length,
      meanPerChain: train.reduce(function (s, o) { return s + Math.log(o.tvl) / Math.max(1, o.chains.length); }, 0) / train.length
    };
    function ols(ids) {
      var k = 2 + ids.length, A = [], b = [], i, j;
      for (i = 0; i < k; i++) { A.push(new Array(k).fill(0)); b.push(0); }
      train.forEach(function (o) {
        var x = [1, Math.log(o.tvl)], y = Math.log(o.mcap);
        ids.forEach(function (id) { x.push(termValue(id, o, center, medAge)); });
        for (i = 0; i < k; i++) { b[i] += x[i] * y; for (j = 0; j < k; j++) A[i][j] += x[i] * x[j]; }
      });
      return solveLinear(A, b);
    }
    var sol = ols(termIds);
    if (sol === null && termIds.length) { sol = ols([]); termIds = []; }
    var coefs = {};
    termIds.forEach(function (id, i) { coefs[id] = sol[2 + i]; });
    return { intercept: sol === null ? 0 : sol[0], slope: sol === null ? 1 : sol[1],
      coefs: coefs, termIds: termIds.slice(), center: center };
  }
  function baseLog(line, o, medAge) {
    var sum = 0;
    line.termIds.forEach(function (id) { sum += line.coefs[id] * termValue(id, o, line.center, medAge); });
    var cs = clamp(sum, -TERM_CLAMP, TERM_CLAMP);
    return { log: line.intercept + line.slope * Math.log(o.tvl) + cs, termSum: cs };
  }
  function growthBucket(c) { c = c === null ? 0 : c; return c < -10 ? 0 : c < 0 ? 1 : c < 10 ? 2 : 3; }
  function fitSpec(train, termIds, prior, medAge) {
    var line = fitLine(train, termIds, medAge), byCat = {}, byBucket = [[], [], [], []];
    train.forEach(function (o) {
      var res = Math.log(o.mcap) - baseLog(line, o, medAge).log;
      (byCat[catKey(o)] = byCat[catKey(o)] || []).push(res);
      byBucket[growthBucket(o.change7d)].push(res);
    });
    var catFactors = {};
    Object.keys(byCat).forEach(function (k) {
      var rs = byCat[k];
      catFactors[k] = { factor: r4(Math.exp(clamp(med(rs) * rs.length / (rs.length + prior), -CAT_CLAMP, CAT_CLAMP))), n: rs.length };
    });
    var growthActive = line.termIds.indexOf("growth") === -1;
    var growthFactors = growthActive ? byBucket.map(function (rs) {
      return rs.length ? r4(Math.exp(clamp(med(rs) * rs.length / (rs.length + prior), -GROWTH_CLAMP, GROWTH_CLAMP))) : 1;
    }) : [1, 1, 1, 1];
    return { line: line, prior: prior, catFactors: catFactors, growthFactors: growthFactors, growthActive: growthActive };
  }
  function priceWithSpec(spec, o, medAge) {
    var b = baseLog(spec.line, o, medAge), base = Math.exp(b.log);
    var cf = spec.catFactors[catKey(o)], catFactor = cf ? cf.factor : 1;
    var growthFactor = spec.growthActive ? spec.growthFactors[growthBucket(o.change7d)] : 1;
    return { fitted: Math.max(1, Math.round(base * catFactor * growthFactor)), base: base,
      sizeMultiple: r4(base / o.tvl), categoryFactor: catFactor,
      termAdjustment: r4(Math.exp(b.termSum)), growthAdjustment: growthFactor };
  }

  /* split-conformal bands from out-of-fold signed log residuals */
  function quantile(sorted, q) {
    return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((sorted.length + 1) * q) - 1))];
  }
  function conformalBands(train, oof) {
    var all = train.map(function (o) { return oof[o.slug]; }).filter(function (x) { return x !== undefined; });
    var sorted = all.slice().sort(function (a, b) { return a - b; });
    var gLow = quantile(sorted, .1), gHigh = quantile(sorted, .9), byCat = {};
    train.forEach(function (o) {
      if (oof[o.slug] !== undefined) (byCat[catKey(o)] = byCat[catKey(o)] || []).push(oof[o.slug]);
    });
    var catOff = {};
    Object.keys(byCat).forEach(function (k) {
      var rs = byCat[k].slice().sort(function (a, b) { return a - b; }), w = rs.length / (rs.length + 20);
      catOff[k] = { low: w * quantile(rs, .1) + (1 - w) * gLow, high: w * quantile(rs, .9) + (1 - w) * gHigh, n: rs.length };
    });
    var covered = 0, widths = [];
    train.forEach(function (o) {
      if (oof[o.slug] === undefined) return;
      var off = catOff[catKey(o)] || { low: gLow, high: gHigh }, pred = o.mcap * Math.exp(-oof[o.slug]);
      var lo = pred * Math.exp(off.low), hi = pred * Math.exp(off.high);
      if (o.mcap >= lo && o.mcap <= hi) covered++;
      widths.push(hi / Math.max(1, lo));
    });
    return { globalLow: gLow, globalHigh: gHigh, byCategory: catOff,
      coveragePct: r2(100 * covered / all.length), medianWidth: r2(med(widths)), tested: all.length };
  }
  function bandFor(bands, o, fitted) {
    var off = bands.byCategory[catKey(o)] || { low: bands.globalLow, high: bands.globalHigh };
    return { low: Math.max(1, Math.round(fitted * Math.exp(off.low))), high: Math.round(fitted * Math.exp(off.high)) };
  }

  /* launch odds: Kaplan-Meier survival; candidates = shrunk category
     rate × age factor. main.ts scores them held-out, ships the winner. */
  function kmCurve(protocols) {
    var pts = protocols.filter(function (p) { return p.ageDays !== null; }), eventAges = {};
    pts.forEach(function (p) { if (!isPreToken(p)) eventAges[p.ageDays] = 1; });
    var steps = [], surv = 1;
    Object.keys(eventAges).map(Number).sort(function (a, b) { return a - b; }).forEach(function (t) {
      var atRisk = 0, events = 0;
      pts.forEach(function (p) { if (p.ageDays >= t) atRisk++; if (p.ageDays === t && !isPreToken(p)) events++; });
      if (atRisk > 0) surv *= (1 - events / atRisk);
      steps.push([t, surv]);
    });
    return steps;
  }
  function survivalAt(steps, age) {
    var s = 1;
    for (var i = 0; i < steps.length; i++) { if (steps[i][0] <= age) s = steps[i][1]; else break; }
    return s;
  }
  function oddsContext(protocols, medAge) {
    var steps = kmCurve(protocols);
    var globalRate = protocols.length ? protocols.filter(function (p) { return !isPreToken(p); }).length / protocols.length : 0;
    var byCat = {}, catRate = {};
    protocols.forEach(function (p) {
      var c = byCat[catKey(p)] = byCat[catKey(p)] || { n: 0, tok: 0 };
      c.n++; if (!isPreToken(p)) c.tok++;
    });
    Object.keys(byCat).forEach(function (k) { catRate[k] = (byCat[k].tok + 20 * globalRate) / (byCat[k].n + 20); });
    var preKnown = protocols.filter(function (p) { return isPreToken(p) && p.ageDays !== null; });
    var curveMean = preKnown.length ? preKnown.reduce(function (s, p) { return s + survivalAt(steps, p.ageDays); }, 0) / preKnown.length : 1;
    var sMed = survivalAt(steps, medAge);
    var hMed = sMed > 0 ? 1 - survivalAt(steps, medAge + HORIZON) / sMed : 0;
    return { steps: steps, globalRate: globalRate, catRate: catRate, curveMean: curveMean, hMed: hMed, medianAge: medAge };
  }
  function oddsFor(modelId, ctx, o) {
    var age = o.ageDays === null ? ctx.medianAge : o.ageDays;
    var rate = ctx.catRate[catKey(o)]; if (rate === undefined) rate = ctx.globalRate;
    var v;
    if (modelId === "base") v = ctx.globalRate;
    else if (modelId === "survival") v = rate * (ctx.curveMean > 0 ? survivalAt(ctx.steps, age) / ctx.curveMean : 1);
    else if (modelId === "horizon") {
      var s = survivalAt(ctx.steps, age);
      v = rate * ((s > 0 && ctx.hMed > 0) ? (1 - survivalAt(ctx.steps, age + HORIZON) / s) / ctx.hMed : 1);
    } else if (modelId === "placebo") v = rate * (1 + .5 * (((o.hash * 2654435761) % 2000) / 1000 - 1));
    else v = rate;
    return clamp(v, .01, .98);
  }
  var ODDS_CANDIDATES = [
    { id: "base", label: "Base rate" },
    { id: "category", label: "Category rate only" },
    { id: "survival", label: "Category × survival factor" },
    { id: "horizon", label: "Category × 2-year horizon" },
    { id: "placebo", label: "Placebo (slug scramble)" }
  ];

  /* farm economics + dated plans */
  function gasFor(chain) { return GAS[chain] !== undefined ? GAS[chain] : .4; }
  function farmEconomics(o, fitted, odds) {
    var chains = o.chains.length ? o.chains : ["Ethereum"], entryIdx = 0, otherGas = null;
    chains.forEach(function (c, i) { if (gasFor(c) < gasFor(chains[entryIdx])) entryIdx = i; });
    chains.forEach(function (c, i) { if (i !== entryIdx && (otherGas === null || gasFor(c) < otherGas)) otherGas = gasFor(c); });
    var gas = gasFor(chains[entryIdx]);
    var tier = o.tvl >= 5e9 ? 500 : o.tvl >= 1e9 ? 250 : o.tvl >= 250e6 ? 150 : o.tvl >= 50e6 ? 100 : o.tvl >= 10e6 ? 50 : 25;
    var weeks = o.ageDays === null ? 8 : o.ageDays < 180 ? 10 : o.ageDays < 540 ? 8 : 6;
    var fees = 2 * gas + weeks * 2 * gas + (otherGas === null ? 0 : 2.5 + otherGas);
    var hours = r2(1 + weeks * .34), cost = r2(fees + hours * EFFORT);
    var capital = Math.max(tier, Math.max(Math.ceil(20 * gas / 5) * 5, Math.ceil(2 * cost / 5) * 5));
    var crowd = clamp(Math.round(fitted / 2500), 5000, 200000);
    var share = r2(fitted * SHARE / crowd), ev = r2(share * odds);
    var hurdle = r2(capital * TBILL * weeks / 52), ratio = r2(ev / cost);
    return { capital_usd: capital, weeks: weeks, entry_chain: chains[entryIdx], total_cost_usd: cost,
      hurdle_usd: hurdle, expected_share_usd: share, expected_value_usd: ev, net_value_usd: r2(ev - cost - hurdle),
      ratio: ratio, verdict: ratio >= 3 ? "strong" : ratio >= 1 ? "worthwhile" : "thin",
      verdict_net: ev >= 3 * (cost + hurdle) ? "strong" : ev >= cost + hurdle ? "worthwhile" : "thin",
      effort_hours: hours, usd_per_hour: r2((ev - cost) / hours), net_usd_per_hour: r2((ev - cost - hurdle) / hours),
      breakeven_fdv_usd: odds > 0 ? Math.round(cost * crowd / (SHARE * odds)) : 0,
      breakeven_share: odds > 0 ? r4(cost * crowd / (fitted * odds)) : 0,
      crowd: crowd, gas: gas, other_gas: otherGas };
  }
  function catKind(category) {
    var c = (category || "").toLowerCase();
    if (/derivative|perp/.test(c)) return "derivatives";
    if (/cdp|lending/.test(c)) return "lending";
    if (/dex|amm|liquidity/.test(c)) return "dex";
    if (/bridge/.test(c)) return "bridge";
    if (/restaking|staking/.test(c)) return "staking";
    if (/curator|allocator|yield/.test(c)) return "vault";
    if (/rwa/.test(c)) return "rwa";
    if (/prediction/.test(c)) return "prediction";
    if (/insurance/.test(c)) return "insurance";
    if (/stable/.test(c)) return "stable";
    return "general";
  }
  var CORE = {
    lending: "supply {cap} of USDC on {name}, borrow about a quarter of it back, then re-supply the borrowed asset so both sides of the market see the wallet",
    dex: "provide {cap} of liquidity to the deepest USDC pool on {name} and keep the position open",
    derivatives: "open a margin account on {name} with {cap} and place a small hedged pair (long and short, similar size) recording trading without directional risk",
    bridge: "bridge {cap} through {name} to the far side, then use the funds in one product there so both legs are recorded",
    staking: "stake {cap} of the base asset through {name}; hold the receipt",
    vault: "deposit {cap} into a {name} vault; hold the shares",
    rwa: "mint or buy {cap} of the yield asset on {name} and hold it",
    prediction: "take small positions in three liquid markets on {name} totalling {cap}, sized so none can hurt",
    insurance: "buy {cap} of cover through {name} on a position the wallet holds",
    stable: "mint or buy {cap} of the {name} stablecoin and put it to work in its own earning product",
    general: "deposit {cap} of USDC into the main {name} product; hold it"
  };
  var PAIR = {
    lending: "a small extra supply and a small borrow", dex: "a small swap and a liquidity top-up",
    derivatives: "a small hedged trade and a margin top-up", bridge: "a small bridge transfer and a swap on the far side",
    staking: "a small extra stake and a reward check", vault: "a small extra deposit and a vault rebalance check",
    prediction: "a small new position and a market resolution check",
    general: "a small deposit and a withdrawal of a few dollars"
  };
  function farmSteps(o, farm, fitted, odds, asOfMs) {
    var kind = catKind(o.category), startMs = asOfMs + 2 * 864e5;
    var weekDate = function (k) { return fmtDate(startMs + 7 * (k - 1) * 864e5); };
    var endDate = fmtDate(startMs + (7 * farm.weeks - 1) * 864e5), midWeek = Math.ceil(farm.weeks / 2);
    var cap = fmtMoney(farm.capital_usd), gas = fmtMoney(farm.gas), twoGas = fmtMoney(r2(2 * farm.gas));
    var chainNote = o.chains.length > 1
      ? "Route through " + farm.entry_chain + ", the cheapest of its " + o.chains.length + " chains at about " + gas + " a transaction."
      : "It runs on " + farm.entry_chain + " at about " + gas + " a transaction.";
    var trend = o.change7d === null ? "TVL trend is unrecorded this week, so keep the cadence even"
      : o.change7d >= 10 ? "TVL is up " + fmtPct1(o.change7d) + " this week, so front-load the first two weeks"
      : o.change7d >= 0 ? "TVL is up " + fmtPct1(o.change7d) + " this week, so keep the cadence even"
      : "TVL is down " + fmtPct1(Math.abs(o.change7d)) + " this week, so keep actions small and steady";
    var steps = [];
    steps.push("Open a fresh wallet for this farm. Fund it with " + cap + " of working capital plus a gas buffer; seed phrase offline. " + chainNote + " Cost: about " + twoGas + " of gas. Time: 10 minutes, once.");
    steps.push("Day 1 (" + weekDate(1) + "): " + CORE[kind].replace("{cap}", cap).replace("{name}", o.name) + ". Cost: " + cap + " capital plus about " + twoGas + " of gas. Time: 20 minutes to set up.");
    steps.push(farm.other_gas !== null
      ? "Week 1 (from " + weekDate(1) + "): open a second position on the next-cheapest chain so the wallet shows on two chains. Cost: about " + fmtMoney(r2(2.5 + farm.other_gas)) + " bridge and gas. Time: 25 minutes, once."
      : "Week 2 (from " + weekDate(2) + "): deepen the position by about half the starting capital so the wallet grows between snapshots instead of sitting flat. Cost: about " + gas + " of gas. Time: 10 minutes, once.");
    steps.push("Weeks 1–2 (" + weekDate(1) + " to " + fmtDate(startMs + 13 * 864e5) + "): two qualifying actions a week — " + (PAIR[kind] || PAIR.general) + ". " + trend + ". Cost: about " + twoGas + " of gas a week. Time: 15 minutes a week.");
    steps.push("Week " + midWeek + " (from " + weekDate(midWeek) + "): mid-run check — position healthy, wallet in the protocol's records, top up gas if thin. Cost: about " + gas + " of gas. Time: 10 minutes, once.");
    steps.push("Weeks 3–" + farm.weeks + " (through " + endDate + "): keep the cadence, otherwise leave the position untouched, so the wallet appears in at least " + farm.weeks + " weekly snapshots. Cost: about " + twoGas + " of gas a week. Time: 15 minutes a week.");
    steps.push("Every week: open the protocol's own " + (kind === "lending" ? "rewards dashboard" : kind === "dex" ? "incentives page" : kind === "staking" ? "rewards page" : "points or rewards page") + ", log the balance, never claim from a link sent by message or social post — claiming happens only on the protocol's own site. Cost: free, never pay to claim. Time: 5 minutes a week.");
    steps.push("Hold the position open through " + endDate + " (end of week " + farm.weeks + "). Do not withdraw early; if " + o.name + " announces an earlier snapshot or points deadline, farm until it passes. Cost: the " + cap + " stays locked. Time: through week " + farm.weeks + ".");
    var verdictLine = farm.verdict_net === "strong" ? "Verdict: strong — worth running at full size."
      : farm.verdict_net === "worthwhile" ? "Verdict: worthwhile — clears cost and hurdle at this size, no larger."
      : "Verdict: thin — does not cover cost plus hurdle; one wallet at the capital floor for two weeks only, then stop unless the fitted value rises.";
    steps.push("The numbers: " + farm.weeks + " weeks at " + cap + " via " + farm.entry_chain + " costs about " + fmtMoney(farm.total_cost_usd) + " all-in (fees + " + farm.effort_hours + " hours at $5/hour) plus a " + fmtMoney(farm.hurdle_usd) + " T-bill hurdle. At a fitted launch value of " + fmtMoney(fitted) + ", one wallet of ~" + groupInt(farm.crowd) + " sees ~" + fmtMoney(farm.expected_share_usd) + ", odds-weighted at " + fmtPct1(odds * 100) + " to " + fmtMoney(farm.expected_value_usd) + " — " + fmtMoney(farm.net_usd_per_hour) + "/hour net. " + verdictLine + " Break-even: " + fmtMoney(farm.breakeven_fdv_usd) + " launch; farms if the community share reaches " + fmtPct1(farm.breakeven_share * 100) + ". Time: " + farm.weeks + " weeks, " + weekDate(1) + " to " + endDate + ".");
    if (farm.verdict_net === "thin")
      steps.push("Exit rule: after week 2 (" + fmtDate(startMs + 13 * 864e5) + "), if the protocol's own channels show no points or snapshot signal, withdraw and redeploy rather than feed a plan that does not pay. Cost: about " + gas + " of gas. Time: 10 minutes, once.");
    return steps;
  }

  /* browser recompute: same arithmetic, from the published fit */
  function recomputeRow(fit, row) {
    var obs = { slug: row.slug, tvl: row.tvl_usd, chains: row.chains, change7d: row.change_7d,
      ageDays: row.age_days, category: row.category, hash: slugHash(row.slug) };
    var center = { meanLogTvl: fit.center.mean_log_tvl, meanPerChain: fit.center.mean_per_chain }, sum = 0;
    fit.coef.forEach(function (c) { sum += c.value * termValue(c.term, obs, center, fit.median_age); });
    var base = Math.exp(fit.intercept + fit.slope * Math.log(obs.tvl) + clamp(sum, -TERM_CLAMP, TERM_CLAMP));
    var catF = fit.category_factor[catKey(obs)]; if (catF === undefined) catF = 1;
    var gF = fit.growth_active ? fit.growth_adjustment[growthBucket(obs.change7d)] : 1;
    var fitted = Math.max(1, Math.round(base * catF * gF));
    var oi = fit.odds_inputs, rate = oi.category_launch_rate[catKey(obs)];
    if (rate === undefined) rate = fit.global_launch_rate;
    var age = obs.ageDays === null ? oi.median_age : obs.ageDays, od;
    if (fit.odds_model === "survival") od = rate * (oi.curve_mean > 0 ? survivalAt(oi.survival_curve, age) / oi.curve_mean : 1);
    else if (fit.odds_model === "horizon") {
      var s = survivalAt(oi.survival_curve, age);
      od = rate * ((s > 0 && oi.horizon_median > 0) ? (1 - survivalAt(oi.survival_curve, age + HORIZON) / s) / oi.horizon_median : 1);
    } else if (fit.odds_model === "base") od = fit.global_launch_rate;
    else od = rate;
    od = r4(clamp(od, .01, .98));
    return { fitted: fitted, odds: od, implied: Math.max(1, Math.round(fitted * od)) };
  }

  var api = { normalizeSnapshot: normalizeSnapshot, recomputeRow: recomputeRow, farmEconomics: farmEconomics,
    fmtMoney: fmtMoney, fmtPct1: fmtPct1, groupInt: groupInt, r2: r2, r4: r4,
    CONSTANTS: { COMMUNITY_SHARE: SHARE, EFFORT_RATE: EFFORT, TBILL_RATE: TBILL },
    core: { isPreToken: isPreToken, catKey: catKey, asideReason: asideReason, med: med, slugHash: slugHash,
      r2: r2, r4: r4, r6: r6, clamp: clamp, TERM_DEFS: TERM_DEFS, ODDS_CANDIDATES: ODDS_CANDIDATES,
      fitSpec: fitSpec, priceWithSpec: priceWithSpec, conformalBands: conformalBands, bandFor: bandFor,
      oddsContext: oddsContext, oddsFor: oddsFor, farmEconomics: farmEconomics, farmSteps: farmSteps } };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof globalThis !== "undefined") globalThis.RadarModel = api;
})();
