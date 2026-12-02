/* Launch Radar v5 entrypoint.
   Reads the frozen snapshot, runs the shared model core
   (dashboard/model.js — the same file the page loads) behind build-time
   gates: a category-prior choice, a two-test term admission with a
   placebo control, five held-out validation passes against a flat
   baseline, a Brier-scored odds audit, and bootstrap rank ranges.
   Writes board.json + data.js, copies the dashboard and screenshots,
   and builds dossier.json last. Deterministic: two runs byte-identical. */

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
function evalSpec(train: any[], termIds: string[], prior: number, medAge: number) {
  const pairs: Pair[] = [];
  const oof: Record<string, number> = {};
  for (let f = 0; f < 5; f++) {
    const tr = train.filter((o) => o.hash % 5 !== f);
    const te = train.filter((o) => o.hash % 5 === f);
    if (!tr.length || !te.length) continue;
    const spec = C.fitSpec(tr, termIds, prior, medAge);
    for (const o of te) {
      const pred = C.priceWithSpec(spec, o, medAge).fitted;
      pairs.push({ pred, act: o.mcap });
      oof[o.slug] = Math.log(o.mcap) - Math.log(pred);
    }
  }
  const ordered = wfOrder(train);
  const cut = Math.floor(ordered.length / 2);
  const wfPairs: Pair[] = [];
  if (cut > 0 && cut < ordered.length) {
    const wspec = C.fitSpec(ordered.slice(0, cut), termIds, prior, medAge);
    for (const o of ordered.slice(cut)) wfPairs.push({ pred: C.priceWithSpec(wspec, o, medAge).fitted, act: o.mcap });
  }
  return { fivefold: scorePairs(pairs), temporal: scorePairs(wfPairs), oof };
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
function validationPasses(train: any[], termIds: string[], prior: number, medAge: number) {
  const halfPairs: Pair[] = [];
  for (let f = 0; f < 2; f++) {
    const spec = C.fitSpec(train.filter((o) => o.hash % 2 !== f), termIds, prior, medAge);
    for (const o of train.filter((o) => o.hash % 2 === f))
      halfPairs.push({ pred: C.priceWithSpec(spec, o, medAge).fitted, act: o.mcap });
  }
  const ev = evalSpec(train, termIds, prior, medAge);
  const locoPairs: Pair[] = [];
  const cats = [...new Set(train.map((o) => C.catKey(o)))];
  for (const k of cats) {
    const spec = C.fitSpec(train.filter((o) => C.catKey(o) !== k), termIds, prior, medAge);
    for (const o of train.filter((o) => C.catKey(o) === k))
      locoPairs.push({ pred: C.priceWithSpec(spec, o, medAge).fitted, act: o.mcap });
  }
  const looPairs: Pair[] = [];
  for (const o of train) {
    const spec = C.fitSpec(train.filter((x) => x.slug !== o.slug), termIds, prior, medAge);
    looPairs.push({ pred: C.priceWithSpec(spec, o, medAge).fitted, act: o.mcap });
  }
  return {
    half: scorePairs(halfPairs), fivefold: ev.fivefold, temporal: ev.temporal,
    categoryHoldout: scorePairs(locoPairs), loo: scorePairs(looPairs), oof: ev.oof,
  };
}

/* ---------- gates: prior choice, term admission, odds audit ---------- */

function choosePrior(train: any[], medAge: number) {
  const rows = [6, 12, 24].map((p) => {
    const ev = evalSpec(train, [], p, medAge);
    return { prior: p, ape: ev.fivefold.medianApe, raw: ev.fivefold.medianApeRaw, shipped: false };
  });
  let best = rows[1];
  for (const r of rows) if (r.raw < best.raw - 1e-12) best = r;
  best.shipped = true;
  return { prior: best.prior, audit: rows.map((r) => ({ prior: r.prior, fivefold_median_ape: r.ape, shipped: r.shipped })) };
}
function admitTerms(train: any[], prior: number, medAge: number) {
  const label: Record<string, string> = {};
  for (const t of C.TERM_DEFS) label[t.id] = t.label;
  const audit: any[] = [];
  const row = (id: string, base: any, tested: any, adopted: boolean, note: string) => {
    audit.push({
      term: id, label: label[id],
      fivefold_base: base.fivefold.medianApe, fivefold_tested: tested.fivefold.medianApe,
      fivefold_change_pct: C.r2(100 * (tested.fivefold.medianApeRaw - base.fivefold.medianApeRaw) / base.fivefold.medianApeRaw),
      temporal_base: base.temporal.medianApe, temporal_tested: tested.temporal.medianApe,
      temporal_change_pct: C.r2(100 * (tested.temporal.medianApeRaw - base.temporal.medianApeRaw) / base.temporal.medianApeRaw),
      miss_base: base.fivefold.typicalMiss, miss_tested: tested.fivefold.typicalMiss,
      adopted, note,
    });
  };
  const plain = evalSpec(train, [], prior, medAge);
  row("placebo", plain, evalSpec(train, ["placebo"], prior, medAge), false,
    "control: a scramble of the slug hash, carrying no information; tested once against the plain line and never shipped, whatever it scores");
  let current: string[] = [];
  let currentEval = plain;
  const candidates = ["age", "chains", "growth", "curvature", "perchain"];
  for (let round = 0; round < 2; round++) {
    let adoptedAny = false;
    for (const id of candidates) {
      if (current.includes(id)) continue;
      const ev = evalSpec(train, [...current, id], prior, medAge);
      const pass = ev.fivefold.medianApeRaw < currentEval.fivefold.medianApeRaw - 1e-9 &&
        ev.temporal.medianApeRaw < currentEval.temporal.medianApeRaw - 1e-9 &&
        ev.fivefold.typicalMiss <= currentEval.fivefold.typicalMiss + 1e-9;
      row(id, currentEval, ev, pass, pass
        ? "kept: lowers the median error on both held-out tests without worsening the typical miss"
        : "refused: must lower the median error on both held-out tests and not worsen the typical miss");
      if (pass) { current = [...current, id]; currentEval = ev; adoptedAny = true; }
    }
    if (!adoptedAny) break;
  }
  return { termIds: current, audit };
}
function oddsAudit(protocols: any[], medAge: number) {
  const score = (ctxFor: (p: any) => any, testSet: any[]) => {
    const sums: Record<string, { b: number; l: number; n: number }> = {};
    for (const c of C.ODDS_CANDIDATES) sums[c.id] = { b: 0, l: 0, n: 0 };
    for (const p of testSet) {
      const ctx = ctxFor(p);
      const y = C.isPreToken(p) ? 0 : 1;
      for (const c of C.ODDS_CANDIDATES) {
        const pr = C.clamp(C.oddsFor(c.id, ctx, p), 1e-6, 1 - 1e-6);
        const s = sums[c.id];
        s.b += (pr - y) * (pr - y);
        s.l += -(y * Math.log(pr) + (1 - y) * Math.log(1 - pr));
        s.n++;
      }
    }
    const out: Record<string, any> = {};
    for (const k of Object.keys(sums)) out[k] = { brier: C.r4(sums[k].b / sums[k].n), logloss: C.r4(sums[k].l / sums[k].n), n: sums[k].n };
    return out;
  };
  const foldCtx: Record<number, any> = {};
  for (let f = 0; f < 5; f++) foldCtx[f] = C.oddsContext(protocols.filter((p) => p.hash % 5 !== f), medAge);
  const five = score((p) => foldCtx[p.hash % 5], protocols);
  const ordered = wfOrder(protocols);
  const cut = Math.floor(ordered.length / 2);
  const wfCtx = C.oddsContext(ordered.slice(0, cut), medAge);
  const temporal = score(() => wfCtx, ordered.slice(cut));
  const rows = C.ODDS_CANDIDATES.map((c: any) => ({
    model: c.id, label: c.label,
    brier_fivefold: five[c.id].brier, brier_temporal: temporal[c.id].brier,
    logloss_fivefold: five[c.id].logloss, logloss_temporal: temporal[c.id].logloss,
    tested_fivefold: five[c.id].n, tested_temporal: temporal[c.id].n, shipped: false,
  }));
  const catRow = rows[1];
  let winner = "category";
  let bestSum = Infinity;
  for (const id of ["survival", "horizon"]) {
    const r = rows.find((x: any) => x.model === id);
    if (r.brier_fivefold < catRow.brier_fivefold && r.brier_temporal < catRow.brier_temporal &&
        r.brier_fivefold + r.brier_temporal < bestSum) {
      bestSum = r.brier_fivefold + r.brier_temporal;
      winner = id;
    }
  }
  for (const r of rows) r.shipped = r.model === winner;
  return { shipped: winner, audit: rows };
}
function ageBandTable(protocols: any[], ctx: any, modelId: string) {
  const bands: [string, (a: number | null) => boolean][] = [
    ["Under 6 months", (a) => a !== null && a < 180],
    ["6–18 months", (a) => a !== null && a >= 180 && a < 540],
    ["18–36 months", (a) => a !== null && a >= 540 && a < 1080],
    ["Over 36 months", (a) => a !== null && a >= 1080],
    ["Age unknown", (a) => a === null],
  ];
  return bands.map(([label, test]) => {
    const inBand = protocols.filter((p) => test(p.ageDays));
    const tok = inBand.filter((p) => !C.isPreToken(p)).length;
    const pre = inBand.filter((p) => C.isPreToken(p));
    return {
      band: label, n: inBand.length, tokened: tok,
      observed_share_pct: inBand.length ? C.r2(100 * tok / inBand.length) : 0,
      mean_odds_pct: pre.length ? C.r2(100 * pre.reduce((s: number, p: any) => s + C.oddsFor(modelId, ctx, p), 0) / pre.length) : 0,
    };
  });
}

/* ---------- bootstrap rank ranges ---------- */

const BOOT_N = 200;
function bootstrapRanks(train: any[], ranked: any[], spec: any, oddsModelId: string, medAge: number) {
  let state = 20261114 >>> 0;
  const ranksBySlug: Record<string, number[]> = {};
  for (const p of ranked) ranksBySlug[p.slug] = [];
  for (let run = 0; run < BOOT_N; run++) {
    const sample: any[] = [];
    for (let i = 0; i < train.length; i++) {
      state = (state * 1664525 + 1013904223) >>> 0;
      sample.push(train[state % train.length]);
    }
    const bspec = C.fitSpec(sample, spec.line.termIds, spec.prior, medAge);
    const bctx = C.oddsContext([...sample, ...ranked], medAge);
    const scored = ranked.map((p) => {
      const pr = C.priceWithSpec(bspec, p, medAge);
      const od = C.r4(C.oddsFor(oddsModelId, bctx, p));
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

  const priorChoice = choosePrior(train, medAge);
  const admission = admitTerms(train, priorChoice.prior, medAge);
  const spec = C.fitSpec(train, admission.termIds, priorChoice.prior, medAge);
  const validation = validationPasses(train, admission.termIds, priorChoice.prior, medAge);
  const flat = flatEval(train);
  const bands = C.conformalBands(train, validation.oof);
  const odds = oddsAudit(protocols, medAge);
  const ctx = C.oddsContext(protocols, medAge);
  const boot = bootstrapRanks(train, ranked, spec, odds.shipped, medAge);

  const rows = ranked.map((p: any) => {
    const pr = C.priceWithSpec(spec, p, medAge);
    const od = C.r4(C.oddsFor(odds.shipped, ctx, p));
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
        term_adjustment: pr.termAdjustment, growth_adjustment: pr.growthAdjustment,
        launch_odds: od, fitted_fdv_usd: pr.fitted, value_low_usd: band.low, value_high_usd: band.high,
        age_days: p.ageDays,
      },
      farm: {
        capital_usd: farm.capital_usd, weeks: farm.weeks, entry_chain: farm.entry_chain,
        total_cost_usd: farm.total_cost_usd, hurdle_usd: farm.hurdle_usd,
        expected_share_usd: farm.expected_share_usd, expected_value_usd: farm.expected_value_usd,
        net_value_usd: farm.net_value_usd, ratio: farm.ratio, verdict: farm.verdict,
        verdict_net: farm.verdict_net, effort_hours: farm.effort_hours, usd_per_hour: farm.usd_per_hour,
        net_usd_per_hour: farm.net_usd_per_hour, breakeven_fdv_usd: farm.breakeven_fdv_usd,
        breakeven_share: farm.breakeven_share,
      },
      farm_steps: C.farmSteps(p, farm, pr.fitted, od, snap.asOfMs),
    };
  }).sort((a: any, b: any) => b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1));
  rows.forEach((r: any, i: number) => {
    r.rank = i + 1;
    if (r.rank_low > r.rank) r.rank_low = r.rank;
    if (r.rank_high < r.rank) r.rank_high = r.rank;
  });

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
    "Bands: the 80% conformal band covered " + bands.coveragePct + "% of held-out launches (target 80%).",
    "Verdicts: " + vnc.strong + " strong, " + vnc.worthwhile + " worthwhile, " + vnc.thin + " thin after the T-bill hurdle (" + vc.strong + "/" + vc.worthwhile + "/" + vc.thin + " before it).",
    "Odds ceiling: " + atCeiling + " rows sit at the 98% launch-odds ceiling.",
    "Training: the pricing line is fitted on " + train.length + " tokened protocols with a market cap; no board row is in the training set.",
    "Rank ranges: each row's range is the 10th–90th percentile of its rank across " + BOOT_N + " bootstrap refits of the shipped spec.",
  ];
  const growthLabels = ["Down more than 10%", "Down up to 10%", "Up to 10%", "Up more than 10%"];
  const data = {
    as_of: snap.asOf, source: snap.source, floor_usd: snap.floorUsd, model_version: "launch-radar-6",
    fit: {
      train_size: train.length,
      reference_multiple: Math.round(Math.exp(spec.line.intercept + spec.line.slope * Math.log(1e8)) / 1e8 * 1000) / 1000,
      slope: spec.line.slope, intercept: spec.line.intercept,
      coef: spec.line.termIds.map((id: string) => ({ term: id, value: spec.line.coefs[id] })),
      center: { mean_log_tvl: spec.line.center.meanLogTvl, mean_per_chain: spec.line.center.meanPerChain },
      median_age: medAge,
      category_factor: Object.fromEntries(Object.keys(spec.catFactors).map((k) => [k, spec.catFactors[k].factor])),
      category_train_n: Object.fromEntries(Object.keys(spec.catFactors).map((k) => [k, spec.catFactors[k].n])),
      growth_adjustment: spec.growthFactors, growth_active: spec.growthActive, term_clamp_mult: 3,
      validation_median_ape: validation.fivefold.medianApe, validation_within_2x_pct: validation.fivefold.within2xPct,
      validation_tested: validation.fivefold.tested, typical_miss_factor: validation.fivefold.typicalMiss,
      flat_typical_miss: flat.fivefold.typicalMiss, conformal_coverage_pct: bands.coveragePct,
      global_launch_rate: C.r4(ctx.globalRate), odds_model: odds.shipped,
      odds_inputs: {
        category_launch_rate: Object.fromEntries(Object.keys(ctx.catRate).map((k) => [k, C.r4(ctx.catRate[k])])),
        survival_curve: ctx.steps.map((s: any) => [s[0], C.r6(s[1])]),
        curve_mean: C.r6(ctx.curveMean), horizon_median: C.r6(ctx.hMed), median_age: medAge,
      },
    },
    accounting: { total: protocols.length, ranked: rows.length, live: live.length, aside: aside.length, aside_reasons: asideCounts },
    watchlist_size: snap.watchlist.length, board_size: rows.length,
    rows, live: liveRows, aside_rows: asideRows, shortlist,
    ledger: {
      terms_adopted: spec.line.termIds.map((id: string) => {
        const d = C.TERM_DEFS.find((t: any) => t.id === id);
        return { term: id, label: d.label, coef: C.r4(spec.line.coefs[id]) };
      }),
      term_audit: admission.audit, prior_audit: priorChoice.audit, prior_shipped: priorChoice.prior,
      growth_factors_active: spec.growthActive,
      categories: Object.keys(spec.catFactors).sort().map((k) => ({ category: k, factor: spec.catFactors[k].factor, train_n: spec.catFactors[k].n })),
      growth: spec.growthFactors.map((f: number, i: number) => ({ bucket: growthLabels[i], factor: f })),
      odds_audit: odds.audit, odds_shipped: odds.shipped, age_odds: ageBandTable(protocols, ctx, odds.shipped),
      validation: {
        half: validation.half, fivefold: validation.fivefold, temporal: validation.temporal,
        category_holdout: validation.categoryHoldout, loo: validation.loo,
        flat: { multiple: flat.multiple, fivefold: flat.fivefold, half: flat.half, temporal: flat.temporal },
      },
      interval: {
        target_pct: 80, coverage_pct: bands.coveragePct, median_width_factor: bands.medianWidth,
        global_low_multiple: C.r4(Math.exp(bands.globalLow)), global_high_multiple: C.r4(Math.exp(bands.globalHigh)),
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
