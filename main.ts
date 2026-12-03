/* Launch Radar v6 entrypoint.
   Reads the frozen snapshot, runs the shared model core
   (dashboard/model.js — the same file the page loads) behind build-time
   gates: a value ladder (flat → size line → category effect → terms,
   each rung kept only if the typical miss improves on both the five-fold
   and the walk-forward test, with a placebo control), a Brier-scored
   odds ladder (ten-fold + walk-forward), range-honesty bands, and
   bootstrap rank ranges. Writes board.json + data.js, copies the
   dashboard and screenshots, builds dossier.json last. Deterministic. */

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDossier } from "./vendor/makefun-board.ts";

const repoDir = dirname(fileURLToPath(import.meta.url));
const model = createRequire(import.meta.url)("./dashboard/model.js");
const C = model.core;

function fail(code: number, message: string): never {
  process.stderr.write("launch-radar: " + message + "\n");
  process.exit(code);
}
function argValue(flag: string): string | null {
  const i = process.argv.indexOf(flag);
  return i !== -1 && i + 1 < process.argv.length ? process.argv[i + 1] : null;
}

/* ---------- held-out scoring ---------- */

type Pair = { pred: number; act: number };
function scorePairs(pairs: Pair[]) {
  const apes = pairs.map((p) => Math.abs(p.pred - p.act) / p.act);
  const logErr = pairs.map((p) => Math.abs(Math.log(p.pred / p.act)));
  const within = pairs.filter((p) => { const r = p.pred / p.act; return r >= 0.5 && r <= 2; }).length;
  return {
    medianApe: C.r4(C.med(apes)), medianApeRaw: C.med(apes),
    typicalMiss: C.r2(Math.exp(C.med(logErr))),
    within2xPct: C.r2(100 * within / pairs.length), tested: pairs.length,
  };
}
function wfOrder(obs: any[]) {
  return obs.filter((o) => o.listedAt !== null).slice()
    .sort((a, b) => (a.listedAt < b.listedAt ? -1 : 1));
}
function evalSpec(train: any[], termIds: string[], prior: number, medAge: number, catMode = "wmean") {
  const pairs: Pair[] = [];
  const oof: Record<string, number> = {};
  const oofPred: Record<string, number> = {};
  for (let f = 0; f < 5; f++) {
    const tr = train.filter((o) => o.hash % 5 !== f);
    const te = train.filter((o) => o.hash % 5 === f);
    if (!tr.length || !te.length) continue;
    const spec = C.fitSpec(tr, termIds, prior, medAge, catMode);
    for (const o of te) {
      const pred = C.priceWithSpec(spec, o, medAge).fitted;
      pairs.push({ pred, act: o.mcap });
      oof[o.slug] = Math.log(o.mcap) - Math.log(pred);
      oofPred[o.slug] = pred;
    }
  }
  const ordered = wfOrder(train);
  const cut = Math.floor(ordered.length / 2);
  const wfPairs: Pair[] = [];
  const wfPred: { o: any; pred: number }[] = [];
  if (cut > 0 && cut < ordered.length) {
    const wspec = C.fitSpec(ordered.slice(0, cut), termIds, prior, medAge, catMode);
    for (const o of ordered.slice(cut)) {
      const pred = C.priceWithSpec(wspec, o, medAge).fitted;
      wfPairs.push({ pred, act: o.mcap });
      wfPred.push({ o, pred });
    }
  }
  return { fivefold: scorePairs(pairs), temporal: scorePairs(wfPairs), oof, oofPred, wfPred };
}
function flatEval(train: any[]) {
  const run = (folds: { train: any[]; test: any[] }[]) => {
    const pairs: Pair[] = [];
    for (const fd of folds) {
      if (!fd.train.length || !fd.test.length) continue;
      const mult = C.med(fd.train.map((o) => o.mcap / o.tvl));
      for (const o of fd.test) pairs.push({ pred: Math.max(1, Math.round(mult * o.tvl)), act: o.mcap });
    }
    return scorePairs(pairs);
  };
  const f5 = [], fh = [];
  for (let f = 0; f < 5; f++) f5.push({ train: train.filter((o) => o.hash % 5 !== f), test: train.filter((o) => o.hash % 5 === f) });
  for (let f = 0; f < 2; f++) fh.push({ train: train.filter((o) => o.hash % 2 !== f), test: train.filter((o) => o.hash % 2 === f) });
  const ordered = wfOrder(train);
  const cut = Math.floor(ordered.length / 2);
  return {
    fivefold: run(f5), half: run(fh),
    temporal: run([{ train: ordered.slice(0, cut), test: ordered.slice(cut) }]),
    multiple: C.r4(C.med(train.map((o) => o.mcap / o.tvl))),
  };
}
function validationPasses(train: any[], termIds: string[], prior: number, medAge: number, catMode = "wmean") {
  const halfPairs: Pair[] = [];
  for (let f = 0; f < 2; f++) {
    const spec = C.fitSpec(train.filter((o) => o.hash % 2 !== f), termIds, prior, medAge, catMode);
    for (const o of train.filter((o) => o.hash % 2 === f))
      halfPairs.push({ pred: C.priceWithSpec(spec, o, medAge).fitted, act: o.mcap });
  }
  const ev = evalSpec(train, termIds, prior, medAge, catMode);
  const locoPairs: Pair[] = [];
  const cats = [...new Set(train.map((o) => C.catKey(o)))];
  for (const k of cats) {
    const spec = C.fitSpec(train.filter((o) => C.catKey(o) !== k), termIds, prior, medAge, catMode);
    for (const o of train.filter((o) => C.catKey(o) === k))
      locoPairs.push({ pred: C.priceWithSpec(spec, o, medAge).fitted, act: o.mcap });
  }
  const looPairs: Pair[] = [];
  for (const o of train) {
    const spec = C.fitSpec(train.filter((x) => x.slug !== o.slug), termIds, prior, medAge, catMode);
    looPairs.push({ pred: C.priceWithSpec(spec, o, medAge).fitted, act: o.mcap });
  }
  return {
    half: scorePairs(halfPairs), fivefold: ev.fivefold, temporal: ev.temporal,
    categoryHoldout: scorePairs(locoPairs), loo: scorePairs(looPairs), oof: ev.oof, oofPred: ev.oofPred, wfPred: ev.wfPred,
  };
}

/* ---------- gates: value ladder, odds ladder ---------- */

/* A rung ships only if the typical miss improves on BOTH held-out tests
   and the median error does not worsen by more than 0.5% on either. */
function rungPass(base: any, tested: any) {
  return tested.fivefold.typicalMiss < base.fivefold.typicalMiss - 1e-9 &&
    tested.temporal.typicalMiss < base.temporal.typicalMiss - 1e-9 &&
    tested.fivefold.medianApeRaw <= base.fivefold.medianApeRaw * 1.005 &&
    tested.temporal.medianApeRaw <= base.temporal.medianApeRaw * 1.005;
}
function valueLadder(train: any[], medAge: number) {
  const label: Record<string, string> = {};
  for (const t of C.TERM_DEFS) label[t.id] = t.label;
  const flat = flatEval(train);
  const ladder: any[] = [{
    rung: "flat", label: "flat median multiple",
    fivefold_miss: flat.fivefold.typicalMiss, temporal_miss: flat.temporal.typicalMiss,
    fivefold_ape: flat.fivefold.medianApe, temporal_ape: flat.temporal.medianApe,
    kept: false, note: "baseline: every launch priced at the median cap/TVL multiple",
  }];
  const line = evalSpec(train, [], 24, medAge, "none");
  ladder.push({
    rung: "line", label: "size line, ln TVL",
    fivefold_miss: line.fivefold.typicalMiss, temporal_miss: line.temporal.typicalMiss,
    fivefold_ape: line.fivefold.medianApe, temporal_ape: line.temporal.medianApe,
    kept: true, note: "log cap on log TVL, no category effect yet",
  });
  /* Category rung: estimator × prior grid; ship the passing cell with
     the lowest typical-miss product. The full grid is published. */
  const grid: any[] = [];
  let catBest: any = null;
  for (const mode of ["median", "wmean"]) for (const prior of [6, 12, 24, 48]) {
    const ev = evalSpec(train, [], prior, medAge, mode);
    const pass = rungPass(line, ev);
    grid.push({
      estimator: mode, prior, fivefold_miss: ev.fivefold.typicalMiss, temporal_miss: ev.temporal.typicalMiss,
      fivefold_ape: ev.fivefold.medianApe, temporal_ape: ev.temporal.medianApe, passes: pass, shipped: false,
    });
    if (pass && (catBest === null || ev.fivefold.typicalMiss * ev.temporal.typicalMiss < catBest.ev.fivefold.typicalMiss * catBest.ev.temporal.typicalMiss))
      catBest = { mode, prior, ev };
  }
  let current: string[] = [], prior = 24, catMode = "none", currentEval = line;
  if (catBest !== null) {
    prior = catBest.prior; catMode = catBest.mode; currentEval = catBest.ev;
    for (const g of grid) g.shipped = g.estimator === catMode && g.prior === prior;
    ladder.push({
      rung: "category", label: "category effect · " + (catMode === "wmean" ? "winsorized mean" : "median") + " · prior " + prior,
      fivefold_miss: currentEval.fivefold.typicalMiss, temporal_miss: currentEval.temporal.typicalMiss,
      fivefold_ape: currentEval.fivefold.medianApe, temporal_ape: currentEval.temporal.medianApe,
      kept: true, note: "shrunk category residuals; grid of 8 estimator/prior cells in the ledger",
    });
  } else {
    ladder.push({
      rung: "category", label: "category effect (8-cell grid)",
      fivefold_miss: line.fivefold.typicalMiss, temporal_miss: line.temporal.typicalMiss,
      fivefold_ape: line.fivefold.medianApe, temporal_ape: line.temporal.medianApe,
      kept: false, note: "no estimator/prior cell improved both tests; the bare line ships",
    });
  }
  for (const id of ["curvature", "growth", "age", "chains", "perchain"]) {
    const ev = evalSpec(train, [...current, id], prior, medAge, catMode);
    const pass = rungPass(currentEval, ev);
    ladder.push({
      rung: id, label: "+ " + label[id],
      fivefold_miss: ev.fivefold.typicalMiss, temporal_miss: ev.temporal.typicalMiss,
      fivefold_ape: ev.fivefold.medianApe, temporal_ape: ev.temporal.medianApe,
      kept: pass, note: pass ? "kept: typical miss improves on both tests" : "tested, not kept: must improve the typical miss on both tests",
    });
    if (pass) { current = [...current, id]; currentEval = ev; }
  }
  const placebo = evalSpec(train, [...current, "placebo"], prior, medAge, catMode);
  ladder.push({
    rung: "placebo", label: "control: slug scramble",
    fivefold_miss: placebo.fivefold.typicalMiss, temporal_miss: placebo.temporal.typicalMiss,
    fivefold_ape: placebo.fivefold.medianApe, temporal_ape: placebo.temporal.medianApe,
    kept: false, note: "must not help; never shipped, whatever it scores",
  });
  return { termIds: current, prior, catMode, ladder, grid, flat };
}

function oddsLadder(protocols: any[], medAge: number) {
  const y = (p: any) => (C.isPreToken(p) ? 0 : 1);
  const score = (pairs: [number, number][]) => {
    let b = 0, l = 0, ok = 0;
    for (const [pr, yy] of pairs) {
      const q = C.clamp(pr, 1e-6, 1 - 1e-6);
      b += (q - yy) * (q - yy); l += -(yy * Math.log(q) + (1 - yy) * Math.log(1 - q));
      if ((q >= .5 ? 1 : 0) === yy) ok++;
    }
    return { brier: C.r4(b / pairs.length), logloss: C.r4(l / pairs.length), rightPct: Math.round(100 * ok / pairs.length), n: pairs.length };
  };
  const evaluate = (featureIds: string[], lambda: number) => {
    const ten: [number, number][] = [];
    for (let f = 0; f < 10; f++) {
      const fit = C.fitOdds(protocols.filter((p) => p.hash % 10 !== f), featureIds, lambda, medAge);
      for (const p of protocols.filter((p) => p.hash % 10 === f)) ten.push([C.oddsPredict(fit, p), y(p)]);
    }
    const ordered = wfOrder(protocols), cut = Math.floor(ordered.length / 2);
    const wfit = C.fitOdds(ordered.slice(0, cut), featureIds, lambda, medAge);
    const wf = ordered.slice(cut).map((p): [number, number] => [C.oddsPredict(wfit, p), y(p)]);
    return { tenfold: score(ten), temporal: score(wf) };
  };
  const allFeats = ["age", "cat", "size", "growth", "chains"];
  const lambdaGrid = [2, 8, 32].map((lam) => {
    const ev = evaluate(allFeats, lam);
    return { lambda: lam, brier_tenfold: ev.tenfold.brier, brier_temporal: ev.temporal.brier, shipped: false };
  });
  let lambda = 8, bestSum = Infinity;
  for (const g of lambdaGrid) if (g.brier_tenfold + g.brier_temporal < bestSum) { bestSum = g.brier_tenfold + g.brier_temporal; lambda = g.lambda; }
  for (const g of lambdaGrid) g.shipped = g.lambda === lambda;
  const label: Record<string, string> = {};
  for (const f of C.ODDS_FEATURES) label[f.id] = f.label;
  const ladder: any[] = [];
  let current: string[] = [], currentEv = evaluate([], lambda);
  ladder.push({
    rung: "base", label: "base rate of peers",
    brier_tenfold: currentEv.tenfold.brier, brier_temporal: currentEv.temporal.brier,
    right_tenfold: currentEv.tenfold.rightPct, right_temporal: currentEv.temporal.rightPct,
    logloss_tenfold: currentEv.tenfold.logloss, logloss_temporal: currentEv.temporal.logloss,
    kept: false, note: "baseline: one rate for every protocol",
  });
  for (const id of allFeats) {
    const ev = evaluate([...current, id], lambda);
    const pass = ev.tenfold.brier < currentEv.tenfold.brier - 1e-9 && ev.temporal.brier < currentEv.temporal.brier - 1e-9;
    ladder.push({
      rung: id, label: "+ " + label[id],
      brier_tenfold: ev.tenfold.brier, brier_temporal: ev.temporal.brier,
      right_tenfold: ev.tenfold.rightPct, right_temporal: ev.temporal.rightPct,
      logloss_tenfold: ev.tenfold.logloss, logloss_temporal: ev.temporal.logloss,
      kept: pass, note: pass ? "kept: Brier improves on both tests" : "tested, not kept: Brier must improve on both tests",
    });
    if (pass) { current = [...current, id]; currentEv = ev; }
  }
  const placebo = evaluate([...current, "placebo"], lambda);
  ladder.push({
    rung: "placebo", label: "control: slug scramble",
    brier_tenfold: placebo.tenfold.brier, brier_temporal: placebo.temporal.brier,
    right_tenfold: placebo.tenfold.rightPct, right_temporal: placebo.temporal.rightPct,
    logloss_tenfold: placebo.tenfold.logloss, logloss_temporal: placebo.temporal.logloss,
    kept: false, note: "must not help; never shipped",
  });
  return { featureIds: current, lambda, ladder, lambdaGrid, shipped: currentEv };
}
function ageBandTable(protocols: any[], fit: any) {
  const bands: [string, (a: number | null) => boolean][] = [
    ["0 to 1 yr", (a) => a !== null && a < 365],
    ["1 to 2 yr", (a) => a !== null && a >= 365 && a < 730],
    ["2 to 3 yr", (a) => a !== null && a >= 730 && a < 1095],
    ["3 or more yr", (a) => a !== null && a >= 1095],
    ["Age unknown", (a) => a === null],
  ];
  return bands.map(([label, test]) => {
    const inBand = protocols.filter((p) => test(p.ageDays));
    const tok = inBand.filter((p) => !C.isPreToken(p)).length;
    const pre = inBand.filter((p) => C.isPreToken(p));
    return {
      band: label, n: inBand.length, tokened: tok,
      observed_share_pct: inBand.length ? C.r2(100 * tok / inBand.length) : 0,
      mean_odds_pct: pre.length ? C.r2(100 * pre.reduce((s: number, p: any) => s + C.oddsPredict(fit, p), 0) / pre.length) : 0,
    };
  });
}

/* ---------- bootstrap rank ranges ---------- */

const BOOT_N = 200;
function bootstrapRanks(train: any[], ranked: any[], spec: any, oddsSpec: any, protocols: any[], medAge: number) {
  let state = 20261114 >>> 0;
  const ranksBySlug: Record<string, number[]> = {};
  for (const p of ranked) ranksBySlug[p.slug] = [];
  for (let run = 0; run < BOOT_N; run++) {
    const sample: any[] = [];
    for (let i = 0; i < train.length; i++) {
      state = (state * 1664525 + 1013904223) >>> 0;
      sample.push(train[state % train.length]);
    }
    const osample: any[] = [];
    for (let i = 0; i < protocols.length; i++) {
      state = (state * 1664525 + 1013904223) >>> 0;
      osample.push(protocols[state % protocols.length]);
    }
    const bspec = C.fitSpec(sample, spec.line.termIds, spec.prior, medAge, spec.catMode);
    const bofit = C.fitOdds(osample, oddsSpec.featureIds, oddsSpec.lambda, medAge, 60);
    const scored = ranked.map((p) => {
      const pr = C.priceWithSpec(bspec, p, medAge);
      const od = C.r4(C.oddsPredict(bofit, p));
      return { slug: p.slug, implied: Math.max(1, Math.round(pr.fitted * od)), tvl: p.tvl };
    }).sort((a, b) => b.implied - a.implied || b.tvl - a.tvl || (a.slug < b.slug ? -1 : 1));
    scored.forEach((s, idx) => ranksBySlug[s.slug].push(idx + 1));
  }
  const out: Record<string, { low: number; high: number }> = {};
  for (const slug of Object.keys(ranksBySlug)) {
    const rs = ranksBySlug[slug].sort((a, b) => a - b);
    out[slug] = { low: rs[Math.floor(0.1 * (rs.length - 1))], high: rs[Math.floor(0.9 * (rs.length - 1))] };
  }
  return out;
}

/* ---------- board assembly ---------- */

function buildRadar(snap: any) {
  const protocols = snap.protocols;
  const watchSet = new Set<string>(snap.watchlist);
  const live = protocols.filter((p: any) => !C.isPreToken(p));
  const aside: { p: any; reason: string }[] = [];
  const ranked: any[] = [];
  for (const p of protocols) {
    if (!C.isPreToken(p)) continue;
    const reason = C.asideReason(p);
    if (reason === null) ranked.push(p);
    else aside.push({ p, reason });
  }
  const train = live.filter((p: any) => p.mcap > 0 && p.tvl > 0);
  const trainAges = train.filter((p: any) => p.ageDays !== null).map((p: any) => p.ageDays);
  const medAge = trainAges.length ? C.med(trainAges) : 365;

  const ladder = valueLadder(train, medAge);
  const spec = C.fitSpec(train, ladder.termIds, ladder.prior, medAge, ladder.catMode);
  const validation = validationPasses(train, ladder.termIds, ladder.prior, medAge, ladder.catMode);
  const flat = ladder.flat;
  const bands = C.conformalBands(train, validation.oof);
  const honestyWf = bands.honesty(validation.wfPred);
  const odds = oddsLadder(protocols, medAge);
  const ofit = C.fitOdds(protocols, odds.featureIds, odds.lambda, medAge);
  const ctx = ofit.ctx;
  const boot = bootstrapRanks(train, ranked, spec, odds, protocols, medAge);

  const rows = ranked.map((p: any) => {
    const pr = C.priceWithSpec(spec, p, medAge);
    const od = C.r4(C.oddsPredict(ofit, p));
    const band = C.bandFor(bands, p, pr.fitted);
    const farm = C.farmEconomics(p, pr.fitted, od);
    return {
      rank: 0, rank_low: boot[p.slug].low, rank_high: boot[p.slug].high,
      slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl,
      change_7d: p.change7d, mcap_usd: p.mcap, listed_at: p.listedAt, gecko_id: p.geckoId,
      symbol: p.symbol, token_status: "pre-token", on_watchlist: watchSet.has(p.slug), age_days: p.ageDays,
      implied_value_usd: Math.max(1, Math.round(pr.fitted * od)),
      model: {
        size_multiple: pr.sizeMultiple, category_factor: pr.categoryFactor,
        term_adjustment: pr.termAdjustment, growth_adjustment: 1,
        launch_odds: od, fitted_fdv_usd: pr.fitted, value_low_usd: band.low, value_high_usd: band.high,
        value_q25_usd: band.q25, value_q75_usd: band.q75,
        age_days: p.ageDays,
      },
      farm: {
        capital_usd: farm.capital_usd, weeks: farm.weeks, entry_chain: farm.entry_chain,
        total_cost_usd: farm.total_cost_usd, fees_usd: farm.fees_usd, hurdle_usd: farm.hurdle_usd,
        expected_share_usd: farm.expected_share_usd, expected_value_usd: farm.expected_value_usd,
        net_value_usd: farm.net_value_usd, ratio: farm.ratio, verdict: farm.verdict,
        verdict_net: farm.verdict_net, effort_hours: farm.effort_hours, usd_per_hour: farm.usd_per_hour,
        net_usd_per_hour: farm.net_usd_per_hour, breakeven_fdv_usd: farm.breakeven_fdv_usd,
        breakeven_share: farm.breakeven_share, breakeven_share_fees: farm.breakeven_share_fees,
        breakeven_odds: farm.breakeven_odds, exit_tvl_usd: farm.exit_tvl_usd,
      },
      farm_steps: C.farmSteps(p, farm, pr.fitted, od, snap.asOfMs),
    };
  }).sort((a: any, b: any) => b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1));
  rows.forEach((r: any, i: number) => {
    r.rank = i + 1;
    if (r.rank_low > r.rank) r.rank_low = r.rank;
    if (r.rank_high < r.rank) r.rank_high = r.rank;
  });

  /* Nearest priced peers per board row: same-category training tokens
     nearest in log TVL, with the held-out (out-of-fold) model multiple. */
  const peers: Record<string, any[]> = {};
  for (const r of rows) {
    const cat = r.category ?? "Uncategorized";
    peers[r.slug] = train.filter((p: any) => C.catKey(p) === cat)
      .sort((a: any, b: any) => Math.abs(Math.log(a.tvl) - Math.log(r.tvl_usd)) - Math.abs(Math.log(b.tvl) - Math.log(r.tvl_usd)))
      .slice(0, 6).map((p: any) => ({
        slug: p.slug, name: p.name, symbol: p.symbol, category: p.category,
        tvl_usd: p.tvl, mcap_usd: p.mcap, cap_tvl: C.r4(p.mcap / p.tvl),
        heldout_multiple: C.r4((validation.oofPred[p.slug] ?? p.mcap) / p.tvl),
      }));
  }
  const totalImplied = rows.reduce((s: number, r: any) => s + r.implied_value_usd, 0);
  const totalTvl = rows.reduce((s: number, r: any) => s + r.tvl_usd, 0);
  const checksum = model.boardChecksum(rows);

  const liveRows = live.filter((p: any) => p.mcap > 0).slice()
    .sort((a: any, b: any) => b.mcap - a.mcap).slice(0, 24).map((p: any) => {
      const pr = C.priceWithSpec(spec, p, medAge);
      return {
        slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl,
        mcap_usd: p.mcap, change_7d: p.change7d, mcap_tvl: C.r4(p.mcap / p.tvl),
        fitted_fdv_usd: pr.fitted, ratio: C.r4(p.mcap / pr.fitted),
      };
    });
  const asideRows = aside.map((a) => ({
    slug: a.p.slug, name: a.p.name, category: a.p.category, chains: a.p.chains,
    tvl_usd: a.p.tvl, age_days: a.p.ageDays, reason: a.reason,
  })).sort((a: any, b: any) => b.tvl_usd - a.tvl_usd);
  const asideCounts: Record<string, number> = {};
  for (const a of aside) asideCounts[a.reason] = (asideCounts[a.reason] || 0) + 1;
  const shortlist = rows.filter((r: any) => r.farm.verdict_net !== "thin").slice()
    .sort((a: any, b: any) => b.farm.net_usd_per_hour - a.farm.net_usd_per_hour || b.implied_value_usd - a.implied_value_usd)
    .slice(0, 8).map((r: any) => ({
      slug: r.slug, name: r.name, rank: r.rank, net_usd_per_hour: r.farm.net_usd_per_hour,
      capital_usd: r.farm.capital_usd, weeks: r.farm.weeks, hours_per_week: C.r2(r.farm.effort_hours / r.farm.weeks),
      expected_value_usd: r.farm.expected_value_usd, net_value_usd: r.farm.net_value_usd, verdict_net: r.farm.verdict_net,
    }));
  const vc: Record<string, number> = { strong: 0, worthwhile: 0, thin: 0 };
  const vnc: Record<string, number> = { strong: 0, worthwhile: 0, thin: 0 };
  for (const r of rows) { vc[r.farm.verdict]++; vnc[r.farm.verdict_net]++; }
  const atCeiling = rows.filter((r: any) => r.model.launch_odds >= 0.98).length;
  const watchOnBoard = rows.filter((r: any) => r.on_watchlist).length;
  const orderOk = rows.every((r: any, i: number) => r.rank === i + 1 && (i === 0 || rows[i - 1].implied_value_usd >= r.implied_value_usd));
  const selfChecks = [
    "Accounting: " + protocols.length + " protocols in the snapshot = " + rows.length + " ranked + " + live.length + " live + " + aside.length + " set aside; the lanes sum to the snapshot.",
    "Watchlist: " + watchOnBoard + " of " + snap.watchlist.length + " watchlist protocols are on the board.",
    "Order: ranks run 1.." + rows.length + " and implied value never rises down the board (" + (orderOk ? "verified" : "FAILED") + ").",
    "Bands: the 80% conformal band covered " + bands.coveragePct + "% of held-out launches (target 80%); the P25–P75 band covered " + bands.honesty(validation.wfPred).in50Pct + "% walk-forward (stated 50%).",
    "Verdicts: " + vnc.strong + " FARM, " + vnc.worthwhile + " marginal, " + vnc.thin + " skip at the printed scenario (deposit 0.02% of TVL, 7% drop share, 12 weeks).",
    "Odds ceiling: " + atCeiling + " rows sit at the 98% token-odds ceiling.",
    "Training: the pricing line is fitted on " + train.length + " tokened protocols with a market cap; no board row is in the training set.",
    "Rank ranges: each row's range is the 10th–90th percentile of its rank across " + BOOT_N + " bootstrap refits of the shipped spec.",
    "Checksum: board rows hash to " + checksum + "; the page recomputes the same hash in the browser.",
  ];
  const keptValue = ladder.ladder.filter((r: any) => r.kept).length;
  const keptOdds = odds.ladder.filter((r: any) => r.kept).length;
  const data = {
    as_of: snap.asOf, source: snap.source, floor_usd: snap.floorUsd, model_version: "launch-radar-7",
    fit: {
      train_size: train.length,
      reference_multiple: Math.round(Math.exp(spec.line.intercept + spec.line.slope * Math.log(1e8)) / 1e8 * 1000) / 1000,
      slope: spec.line.slope, intercept: spec.line.intercept,
      coef: spec.line.termIds.map((id: string) => ({ term: id, value: spec.line.coefs[id] })),
      center: { mean_log_tvl: spec.line.center.meanLogTvl, mean_per_chain: spec.line.center.meanPerChain },
      median_age: medAge,
      category_factor: Object.fromEntries(Object.keys(spec.catFactors).map((k) => [k, spec.catFactors[k].factor])),
      category_train_n: Object.fromEntries(Object.keys(spec.catFactors).map((k) => [k, spec.catFactors[k].n])),
      growth_adjustment: [1, 1, 1, 1], growth_active: false, term_clamp_mult: 3,
      cat_mode: ladder.catMode, cat_prior: ladder.prior,
      cat_min: Math.min(...Object.values(spec.catFactors).map((c: any) => c.factor)),
      cat_max: Math.max(...Object.values(spec.catFactors).map((c: any) => c.factor)),
      validation_median_ape: validation.fivefold.medianApe, validation_within_2x_pct: validation.fivefold.within2xPct,
      validation_tested: validation.fivefold.tested, typical_miss_factor: validation.fivefold.typicalMiss,
      wf_typical_miss: validation.temporal.typicalMiss, flat_typical_miss: flat.fivefold.typicalMiss,
      flat_wf_miss: flat.temporal.typicalMiss, conformal_coverage_pct: bands.coveragePct,
      global_launch_rate: C.r4(ctx.globalRate), odds_model: odds.featureIds.join("+") || "base",
      odds_inputs: {
        category_launch_rate: ctx.catRate,
        feature_ids: odds.featureIds, intercept: ofit.intercept, weights: ofit.weights,
        mu: ofit.mu, sd: ofit.sd, lambda: odds.lambda, median_age: medAge,
      },
    },
    accounting: {
      total: protocols.length, ranked: rows.length, live: live.length, aside: aside.length, aside_reasons: asideCounts,
      ranked_watchlist: rows.filter((r: any) => r.on_watchlist).length,
      ranked_offlist: rows.filter((r: any) => !r.on_watchlist).length,
      live_priced: train.length, live_nocap: live.length - train.length,
    },
    totals: { implied_usd: totalImplied, tvl_usd: totalTvl, checksum },
    watchlist_size: snap.watchlist.length, board_size: rows.length,
    rows, live: liveRows, aside_rows: asideRows, shortlist, peers,
    ledger: {
      terms_adopted: spec.line.termIds.map((id: string) => {
        const d = C.TERM_DEFS.find((t: any) => t.id === id);
        return { term: id, label: d.label, coef: C.r4(spec.line.coefs[id]) };
      }),
      value_ladder: ladder.ladder, category_grid: ladder.grid, prior_shipped: ladder.prior, cat_mode: ladder.catMode,
      kept_value: keptValue, kept_odds: keptOdds,
      categories: Object.keys(spec.catFactors).sort().map((k) => ({ category: k, factor: spec.catFactors[k].factor, train_n: spec.catFactors[k].n })),
      odds_ladder: odds.ladder, odds_lambda_grid: odds.lambdaGrid, odds_shipped: odds.featureIds,
      age_odds: ageBandTable(protocols, ofit),
      range_honesty: {
        fivefold: bands.honesty(train.filter((o: any) => validation.oof[o.slug] !== undefined).map((o: any) => ({ o, pred: validation.oofPred[o.slug] }))),
        temporal: honestyWf,
      },
      validation: {
        half: validation.half, fivefold: validation.fivefold, temporal: validation.temporal,
        category_holdout: validation.categoryHoldout, loo: validation.loo,
        flat: { multiple: flat.multiple, fivefold: flat.fivefold, half: flat.half, temporal: flat.temporal },
      },
      interval: {
        target_pct: 80, coverage_pct: bands.coveragePct, median_width_factor: bands.medianWidth,
        global_low_multiple: C.r4(Math.exp(bands.global.q10)), global_high_multiple: C.r4(Math.exp(bands.global.q90)),
        q25_multiple: C.r4(Math.exp(bands.global.q25)), q75_multiple: C.r4(Math.exp(bands.global.q75)),
        tested: bands.tested,
      },
      anchors: train.slice().sort((a: any, b: any) => b.mcap - a.mcap).map((p: any) => {
        const pr = C.priceWithSpec(spec, p, medAge);
        return {
          slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl,
          actual_usd: p.mcap, fitted_usd: pr.fitted, ratio: C.r4(p.mcap / pr.fitted),
        };
      }),
      self_checks: selfChecks, verdict_counts: vc, verdict_net_counts: vnc,
    },
  };
  return { rows, data };
}

/* ---------- entrypoint ---------- */

const inputArg = argValue("--input") ?? "/input/snapshot.json";
const outputDir = argValue("--output") ?? process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
const snapshotPath = existsSync(inputArg) && statSync(inputArg).isDirectory()
  ? join(inputArg, "snapshot.json") : inputArg;
if (!existsSync(snapshotPath)) fail(2, "snapshot not found at " + snapshotPath);

let raw: any;
try {
  raw = JSON.parse(readFileSync(snapshotPath, "utf8"));
} catch (err) {
  fail(2, "snapshot is not readable JSON: " + String(err));
}
let built: { rows: any[]; data: any };
try {
  built = buildRadar(model.normalizeSnapshot(raw));
} catch (err) {
  fail(1, "model build failed: " + String(err));
}
const { rows, data } = built;

/* Board gate: refuse to publish a board that breaks the stated contract. */
const problems: string[] = [];
const watchOnBoard = new Set(rows.filter((r: any) => r.on_watchlist).map((r: any) => r.slug));
for (const slug of raw.watchlist as string[]) {
  if (!watchOnBoard.has(slug)) problems.push("watchlist protocol missing from board: " + slug);
}
if (rows.length < 100 || rows.length > 4000) problems.push("board row count out of range: " + rows.length);
rows.forEach((r: any, i: number) => {
  if (r.rank !== i + 1) problems.push("rank sequence broken at row " + i);
  if (i > 0 && rows[i - 1].implied_value_usd < r.implied_value_usd) problems.push("implied value rises at rank " + r.rank);
  if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 1e14)
    problems.push("implied value not a positive whole number at rank " + r.rank);
  if (r.rank_low > r.rank || r.rank_high < r.rank) problems.push("rank range does not contain rank at " + r.slug);
  if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12)
    problems.push("farm step count out of range at " + r.slug);
  else for (const step of r.farm_steps) {
    const len = String(step).trim().length;
    if (len < 20 || len > 600) problems.push("farm step length " + len + " at " + r.slug);
  }
});
if (rows.length >= 2 && rows[0].implied_value_usd === rows[rows.length - 1].implied_value_usd)
  problems.push("first and last implied values are equal");
const acc = data.accounting;
if (acc.ranked + acc.live + acc.aside !== acc.total) problems.push("lanes do not sum to the snapshot total");
if (problems.length) fail(1, "board gate refused: " + problems.slice(0, 5).join("; "));

mkdirSync(outputDir, { recursive: true });
writeFileSync(join(outputDir, "board.json"), JSON.stringify({ rows }) + "\n");
writeFileSync(join(outputDir, "data.js"), "window.RADAR = " + JSON.stringify(data) + ";\n");

function copyFlat(fromDir: string, toDir: string): string[] {
  mkdirSync(toDir, { recursive: true });
  const names = readdirSync(fromDir).filter((n) => !n.startsWith(".")).sort();
  for (const name of names) copyFileSync(join(fromDir, name), join(toDir, name));
  return names;
}
copyFlat(join(repoDir, "dashboard"), join(outputDir, "dashboard"));
const shotNames = copyFlat(join(repoDir, "screenshots"), join(outputDir, "screenshots"));
const PLAIN = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
if (shotNames.length < 3) fail(1, "fewer than 3 screenshots in the repo");
for (const name of shotNames) if (!PLAIN.test(name)) fail(1, "screenshot name not plain: " + name);

const dossier = buildDossier(outputDir, {
  text_max_bytes: 65536,
  screenshots: { max: 4, max_bytes: 512 * 1024 },
  dashboard: { max_files: 400, max_bytes: 4 * 1024 * 1024 },
});
writeFileSync(join(outputDir, "dossier.json"), dossier);

const fit = data.fit;
const vnc = data.ledger.verdict_net_counts;
process.stdout.write(
  "snapshot " + data.as_of + ": " + acc.total + " protocols = " + acc.ranked + " ranked + " +
  acc.live + " live (" + fit.train_size + " training) + " + acc.aside + " set aside; watchlist " +
  data.watchlist_size + "/" + data.watchlist_size + " on board\n");
process.stdout.write(
  "fit: reference multiple " + fit.reference_multiple + "x at $100M TVL; held-out median error " +
  Math.round(fit.validation_median_ape * 100) + "% (typical miss x" + fit.typical_miss_factor +
  " vs flat x" + fit.flat_typical_miss + "); within 2x " + fit.validation_within_2x_pct + "%\n");
process.stdout.write(
  "coverage: conformal band " + fit.conformal_coverage_pct + "% realised vs 80% target; verdicts " +
  vnc.strong + " strong / " + vnc.worthwhile + " worthwhile / " + vnc.thin + " thin after hurdle\n");
process.stdout.write(
  "wrote board.json (" + rows.length + " rows), data.js, dashboard/, " + shotNames.length +
  " screenshots, dossier.json to " + outputDir + "\n");
