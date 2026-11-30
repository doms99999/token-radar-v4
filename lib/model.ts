// Launch Radar — the whole value model, written from the prose brief.
//
// The program reads one sealed DefiLlama snapshot and ranks every pre-token
// protocol on the watchlist by stated implied value: a fitted launch value
// (ordinary least squares of log market cap on log TVL over the snapshot's
// own tokened protocols, plus the one value term that passes two held-out
// tests) weighted by launch odds (a Kaplan-Meier survival curve over the
// whole universe). Every farm plan is then priced in dollars against its
// full cost. Nothing here names a protocol: every number is fitted from
// the snapshot's own figures.

export const LN3 = Math.log(3);
export const LN6 = Math.log(6);
export const LN18 = Math.log(1.8);

export interface Protocol {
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
  protocols: Protocol[];
  watchlist: string[];
}

export interface Obs {
  p: Protocol;
  age: number | null;
}

export interface FitResult {
  intercept: number;
  slope: number;
  coefs: number[];
  termIds: string[];
  catFactors: Map<string, { factor: number; train_n: number }>;
  growth: { factor: number; train_n: number }[];
  interval: Conformal | null;
}

export interface Price {
  fitted: number;
  fittedRaw: number;
  implied: number;
  odds: number;
  valueLow: number;
  valueHigh: number;
  sizeMultiple: number;
  categoryFactor: number;
  termAdjustment: number;
  growthAdjustment: number;
  line: number;
  intercept: number;
  slope: number;
}

export interface Conformal {
  coveragePct: number;
  globalLow: number;
  globalHigh: number;
  perCat: Map<string, { low: number; high: number }>;
}

export interface Survival {
  at: (age: number | null) => number;
  mean: number;
  catRate: (category: string) => number;
}

// ---------- small numeric helpers ----------

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

// Round to a fixed number of decimals, halves rounding up.
export function roundTo(v: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.round(v * f) / f;
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

// The slug hash is the sum of the slug's UTF-16 code units.
export function slugHash(slug: string): number {
  let h = 0;
  for (let i = 0; i < slug.length; i++) h += slug.charCodeAt(i);
  return h;
}

function money0(v: number): string {
  return "$" + Math.round(v).toLocaleString("en-US");
}

export function fmtMoney(v: number): string {
  if (v >= 1e9) return "$" + (v / 1e9).toFixed(2) + "B";
  if (v >= 1e6) return "$" + (v / 1e6).toFixed(2) + "M";
  if (v >= 1e3) return "$" + (v / 1e3).toFixed(1) + "K";
  return money0(v);
}

// ---------- snapshot parsing ----------

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function keepString(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

function keepNumber(v: unknown): number | null {
  return isFiniteNumber(v) ? v : null;
}

export function parseSnapshot(raw: unknown): Snapshot {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error("snapshot must be a JSON object");
  }
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) {
    throw new Error("snapshot as_of must be a year-month-day string");
  }
  if (typeof o.source !== "string") throw new Error("snapshot source must be a string");
  if (!isFiniteNumber(o.floor_usd) || o.floor_usd <= 0 || Math.floor(o.floor_usd) !== o.floor_usd) {
    throw new Error("snapshot floor_usd must be a positive whole number");
  }
  if (!Array.isArray(o.protocols)) throw new Error("snapshot protocols must be an array");
  if (!Array.isArray(o.watchlist) || !o.watchlist.every((s) => typeof s === "string")) {
    throw new Error("snapshot watchlist must be an array of strings");
  }
  const protocols: Protocol[] = o.protocols.map((item: unknown, i: number) => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      throw new Error("protocol " + i + " must be an object");
    }
    const p = item as Record<string, unknown>;
    if (typeof p.slug !== "string") throw new Error("protocol " + i + " slug must be a string");
    if (typeof p.name !== "string") throw new Error("protocol " + i + " name must be a string");
    if (!isFiniteNumber(p.tvl_usd)) throw new Error("protocol " + i + " tvl_usd must be a finite number");
    if (!(p.category === null || typeof p.category === "string")) {
      throw new Error("protocol " + i + " category must be a string or null");
    }
    if (!Array.isArray(p.chains)) throw new Error("protocol " + i + " chains must be an array");
    return {
      slug: p.slug,
      name: p.name,
      category: p.category as string | null,
      chains: (p.chains as unknown[]).filter((c): c is string => typeof c === "string"),
      tvl_usd: p.tvl_usd as number,
      change_7d: keepNumber(p.change_7d),
      mcap_usd: keepNumber(p.mcap_usd),
      listed_at: keepString(p.listed_at),
      gecko_id: keepString(p.gecko_id),
      symbol: keepString(p.symbol),
    };
  });
  return {
    as_of: o.as_of as string,
    source: o.source as string,
    floor_usd: o.floor_usd as number,
    protocols,
    watchlist: [...(o.watchlist as string[])],
  };
}

// ---------- derived definitions ----------

// Whole days from listed_at to as_of, counting from UTC midnight on each
// date, clamped at zero. Null when either date is missing or unparseable.
export function ageDays(listedAt: string | null, asOf: string): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(listedAt + "T00:00:00Z");
  const b = Date.parse(asOf + "T00:00:00Z");
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.max(0, Math.floor((b - a) / 86400000));
}

export function isTokened(p: Protocol): boolean {
  return !(p.mcap_usd === null && p.gecko_id === null && p.symbol === null);
}

export function displayCategory(p: Protocol): string {
  return p.category === null ? "Uncategorized" : p.category;
}

const STAKED_OR_BRIDGED_CATEGORIES = new Set([
  "Liquid Staking",
  "Liquid Restaking",
  "Restaked BTC",
  "Canonical Bridge",
  "Bridge",
  "Cross Chain Bridge",
]);

const EXCHANGE_NAMES = ["Binance", "Coinbase", "Bybit", "Kraken", "Bitget", "OKX", "Bitfinex", "Gemini"];

// The set-aside reasons, checked in the brief's order. Returns null when
// the protocol is a ranking candidate.
export function asideReason(p: Protocol): string | null {
  if (isTokened(p)) return "tokened";
  if (p.category === "CEX") return "exchange";
  // A version marker at the end of the name: a space, V or v, digits with
  // an optional dotted part — or a bare digits-dot-digits tail.
  if (/\s[Vv]\d+(\.\d+)?$/.test(p.name) || /\d+\.\d+$/.test(p.name)) return "versioned pool";
  // A whole word "wrapped", "staked", or "staking" anywhere in the name.
  if (/\bwrapped\b|\bstaked\b|\bstaking\b/i.test(p.name)) return "wrapped or staked product";
  if (p.category !== null && STAKED_OR_BRIDGED_CATEGORIES.has(p.category)) {
    return "staked or bridged product";
  }
  // The name begins with an exchange name as a whole word.
  for (const ex of EXCHANGE_NAMES) {
    if (p.name === ex || p.name.startsWith(ex + " ")) return "exchange product";
  }
  return null;
}

// ---------- candidate value terms ----------

export const TERM_LABELS: Record<string, string> = {
  age: "log age in years",
  chains: "log chain count",
  growth: "weekly change, continuous",
  placebo: "placebo (slug-hash scramble)",
};

export function termValue(id: string, obs: Obs, medianAge: number): number {
  if (id === "age") {
    const age = obs.age === null ? medianAge : obs.age;
    return Math.log(1 + age / 365);
  }
  if (id === "chains") return Math.log(1 + obs.p.chains.length);
  if (id === "growth") {
    const c = obs.p.change_7d === null ? 0 : obs.p.change_7d;
    return clamp(c / 100, -1.5, 1.5);
  }
  if (id === "placebo") {
    // A scramble of the slug hash: carries no information about the
    // protocol, so the admission tests must refuse it.
    return ((slugHash(obs.p.slug) * 2654435761) % 2000) / 1000 - 1;
  }
  return 0;
}

export function growthBucket(change: number | null): number {
  const c = change === null ? 0 : change;
  if (c < -10) return 0;
  if (c < 0) return 1;
  if (c < 10) return 2;
  return 3;
}

// ---------- fitting one pricing spec ----------

// Solve a small dense linear system by Gaussian elimination with partial
// pivoting. Returns null when the system is singular.
function solveLinear(a: number[][], b: number[]): number[] | null {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    let best = Math.abs(m[col][col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(m[r][col]);
      if (v > best) { best = v; pivot = r; }
    }
    if (best < 1e-12) return null;
    if (pivot !== col) {
      const tmp = m[col];
      m[col] = m[pivot];
      m[pivot] = tmp;
    }
    for (let r = col + 1; r < n; r++) {
      const factor = m[r][col] / m[col][col];
      for (let c = col; c <= n; c++) m[r][c] -= factor * m[col][c];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = m[r][n];
    for (let c = r + 1; c < n; c++) s -= m[r][c] * x[c];
    x[r] = s / m[r][r];
  }
  return x;
}

// Ordinary least squares of log market cap on log TVL plus the admitted
// terms, solved through the normal equations. The term part of each
// predictor is clamped so the admitted terms together move a price by at
// most a factor of three either way.
export function fitSpec(train: Obs[], termIds: string[], medianAge: number): FitResult {
  const k = 2 + termIds.length;
  const xtx: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const xty: number[] = new Array<number>(k).fill(0);
  const rows: number[][] = [];
  const targets: number[] = [];
  for (const obs of train) {
    const row = [1, Math.log(obs.p.tvl_usd)];
    for (const id of termIds) row.push(termValue(id, obs, medianAge));
    rows.push(row);
    targets.push(Math.log(obs.p.mcap_usd as number));
    for (let i = 0; i < k; i++) {
      xty[i] += row[i] * targets[targets.length - 1];
      for (let j = 0; j < k; j++) xtx[i][j] += row[i] * row[j];
    }
  }
  let coefs = solveLinear(xtx, xty);
  let usedTerms = termIds;
  if (coefs === null && termIds.length > 0) {
    // Singular with terms: fall back to the plain log-log line.
    const plain = fitSpec(train, [], medianAge);
    return { ...plain, termIds: [], coefs: [] };
  }
  if (coefs === null) {
    // Even the plain line is singular: intercept zero, slope one.
    coefs = [0, 1];
  }
  const intercept = coefs[0];
  const slope = coefs[1];
  const termCoefs = coefs.slice(2);

  // Clamped linear predictors and residuals (log market cap minus the
  // clamped predictor — before any category or growth factor).
  const clampedPred: number[] = [];
  const residuals: number[] = [];
  for (let i = 0; i < train.length; i++) {
    let termPart = 0;
    for (let j = 0; j < usedTerms.length; j++) {
      termPart += termCoefs[j] * rows[i][2 + j];
    }
    const clamped = clamp(termPart, -LN3, LN3);
    const pred = intercept + slope * rows[i][1] + clamped;
    clampedPred.push(pred);
    residuals.push(targets[i] - pred);
  }

  // Category factors: shrunk median residual per category, prior 12,
  // clamped to a factor of six either way.
  const byCat = new Map<string, number[]>();
  for (let i = 0; i < train.length; i++) {
    const cat = displayCategory(train[i].p);
    const list = byCat.get(cat);
    if (list) list.push(residuals[i]);
    else byCat.set(cat, [residuals[i]]);
  }
  const catFactors = new Map<string, { factor: number; train_n: number }>();
  for (const [cat, list] of byCat) {
    const med = median(list);
    const shrunk = clamp((med * list.length) / (list.length + 12), -LN6, LN6);
    catFactors.set(cat, { factor: Math.exp(shrunk), train_n: list.length });
  }

  // Growth factors: the same shrunk-median formula per weekly-change
  // bucket, clamped to a factor of 1.8. Switched off entirely while the
  // weekly-change term is admitted, so growth is never counted twice.
  const growthOff = usedTerms.includes("growth");
  const byBucket: number[][] = [[], [], [], []];
  for (let i = 0; i < train.length; i++) {
    byBucket[growthBucket(train[i].p.change_7d)].push(residuals[i]);
  }
  const growth = byBucket.map((list) => {
    if (growthOff) return { factor: 1, train_n: list.length };
    const med = median(list);
    const shrunk = clamp((med * list.length) / (list.length + 12), -LN18, LN18);
    return { factor: Math.exp(shrunk), train_n: list.length };
  });

  return {
    intercept,
    slope,
    coefs: termCoefs,
    termIds: usedTerms,
    catFactors,
    growth,
    interval: null,
  };
}

// The clamped term contribution of one observation under a fit.
function clampedTermPart(fit: FitResult, obs: Obs, medianAge: number): number {
  let part = 0;
  for (let j = 0; j < fit.termIds.length; j++) {
    part += fit.coefs[j] * termValue(fit.termIds[j], obs, medianAge);
  }
  return clamp(part, -LN3, LN3);
}

// The unrounded fitted launch value (before rounding to whole dollars).
export function rawFittedValue(fit: FitResult, obs: Obs, medianAge: number): number {
  const line = fit.intercept + fit.slope * Math.log(obs.p.tvl_usd);
  const cat = fit.catFactors.get(displayCategory(obs.p));
  const catF = cat === undefined ? 1 : cat.factor;
  const growthF = fit.growth[growthBucket(obs.p.change_7d)].factor;
  return Math.exp(line + clampedTermPart(fit, obs, medianAge)) * catF * growthF;
}

// ---------- pricing one protocol ----------

// Price one protocol under a fit. The published fitted value is the
// unrounded value rounded to whole dollars; the implied value, and the
// value range, multiply the UNROUNDED fitted value (a rounded multiply
// leaves the top row a dollar short of its target). When no survival
// curve is supplied the odds read as zero; when no conformal band is
// attached the range reads as the fitted value itself.
export function priceWithFit(
  fit: FitResult,
  obs: Obs,
  survival?: Survival,
  medianAge = 1000,
): Price {
  const line = fit.intercept + fit.slope * Math.log(obs.p.tvl_usd);
  const clamped = clampedTermPart(fit, obs, medianAge);
  const cat = fit.catFactors.get(displayCategory(obs.p));
  const catF = cat === undefined ? 1 : cat.factor;
  const growthF = fit.growth[growthBucket(obs.p.change_7d)].factor;
  const raw = Math.exp(line + clamped) * catF * growthF;
  const fitted = Math.round(raw);
  const odds = survival === undefined ? 0 : clamp(launchOdds(survival, obs, medianAge), 0.01, 0.98);
  const implied = survival === undefined ? 0 : Math.max(1, Math.round(raw * odds));
  let valueLow = fitted;
  let valueHigh = fitted;
  if (fit.interval !== null) {
    const off = fit.interval.perCat.get(displayCategory(obs.p)) ?? {
      low: fit.interval.globalLow,
      high: fit.interval.globalHigh,
    };
    valueLow = Math.max(1, Math.round(raw * Math.exp(off.low)));
    valueHigh = Math.round(raw * Math.exp(off.high));
  }
  return {
    fitted,
    fittedRaw: raw,
    implied,
    odds,
    valueLow,
    valueHigh,
    sizeMultiple: Math.exp(line) / obs.p.tvl_usd,
    categoryFactor: catF,
    termAdjustment: Math.exp(clamped),
    growthAdjustment: growthF,
    line,
    intercept: fit.intercept,
    slope: fit.slope,
  };
}

// ---------- launch odds: Kaplan-Meier survival ----------

export function buildSurvival(all: Obs[], medianAge: number): Survival {
  const points = all
    .filter((o) => o.age !== null)
    .map((o) => ({ age: o.age as number, event: isTokened(o.p) }));
  const eventAges = [...new Set(points.filter((pt) => pt.event).map((pt) => pt.age))].sort((a, b) => a - b);
  const steps: { t: number; s: number }[] = [];
  let s = 1;
  for (const t of eventAges) {
    const atRisk = points.filter((pt) => pt.age >= t).length;
    const events = points.filter((pt) => pt.event && pt.age === t).length;
    s = s * (1 - events / atRisk);
    steps.push({ t, s });
  }
  const at = (age: number | null): number => {
    const a = age === null ? medianAge : age;
    let v = 1;
    for (const step of steps) {
      if (step.t <= a) v = step.s;
      else break;
    }
    return v;
  };
  const preTokenKnown = all.filter((o) => !isTokened(o.p) && o.age !== null);
  const mean = preTokenKnown.length === 0
    ? 1
    : preTokenKnown.reduce((sum, o) => sum + at(o.age), 0) / preTokenKnown.length;
  const total = all.length;
  const tokened = all.filter((o) => isTokened(o.p)).length;
  const globalRate = total === 0 ? 0 : tokened / total;
  const catRate = (category: string): number => {
    const inCat = all.filter((o) => displayCategory(o.p) === category);
    const tokInCat = inCat.filter((o) => isTokened(o.p)).length;
    return (tokInCat + 20 * globalRate) / (inCat.length + 20);
  };
  return { at, mean, catRate };
}

export function launchOdds(survival: Survival, obs: Obs, medianAge: number): number {
  const ratio = survival.mean === 0 ? 1 : survival.at(obs.age) / survival.mean;
  return survival.catRate(displayCategory(obs.p)) * ratio;
}

// ---------- split-conformal 80 percent bands ----------

function conformalQuantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((sorted.length + 1) * q) - 1));
  return sorted[idx];
}

// Build the conformal band from the five-fold out-of-fold log residuals
// (log actual market cap minus log predicted fitted value, unrounded).
// Returns the realised coverage: the share of training protocols whose
// residual lies between their category's low and high offsets inclusive.
export function buildConformal(train: Obs[], residuals: Map<string, number>): Conformal {
  const allRes = [...residuals.values()].sort((a, b) => a - b);
  const globalLow = conformalQuantile(allRes, 0.1);
  const globalHigh = conformalQuantile(allRes, 0.9);
  const byCat = new Map<string, number[]>();
  for (const obs of train) {
    const r = residuals.get(obs.p.slug);
    if (r === undefined) continue;
    const cat = displayCategory(obs.p);
    const list = byCat.get(cat);
    if (list) list.push(r);
    else byCat.set(cat, [r]);
  }
  const perCat = new Map<string, { low: number; high: number }>();
  for (const [cat, list] of byCat) {
    const sorted = [...list].sort((a, b) => a - b);
    const w = list.length / (list.length + 20);
    perCat.set(cat, {
      low: w * conformalQuantile(sorted, 0.1) + (1 - w) * globalLow,
      high: w * conformalQuantile(sorted, 0.9) + (1 - w) * globalHigh,
    });
  }
  let inside = 0;
  for (const obs of train) {
    const r = residuals.get(obs.p.slug);
    if (r === undefined) continue;
    const off = perCat.get(displayCategory(obs.p)) ?? { low: globalLow, high: globalHigh };
    if (r >= off.low && r <= off.high) inside++;
  }
  const coveragePct = train.length === 0 ? 0 : roundTo((inside / train.length) * 100, 1);
  return { coveragePct, globalLow, globalHigh, perCat };
}

// ---------- validation: four held-out passes ----------

export interface Scored {
  median_ape: number;
  typical_miss_factor: number;
  within_2x_pct: number;
  tested: number;
}

// Score a list of (predicted, actual) pairs the same way in every pass:
// median absolute percentage error, typical multiplicative miss, share
// within a factor of two, and the pair count.
export function scorePairs(pairs: { pred: number; actual: number }[]): Scored {
  if (pairs.length === 0) {
    return { median_ape: 0, typical_miss_factor: 0, within_2x_pct: 0, tested: 0 };
  }
  const apes = pairs.map(({ pred, actual }) => Math.abs(pred - actual) / actual);
  const logErrs = pairs.map(({ pred, actual }) => Math.abs(Math.log(pred / actual)));
  const within = pairs.filter(({ pred, actual }) => pred >= actual / 2 && pred <= actual * 2).length;
  return {
    median_ape: roundTo(median(apes), 4),
    typical_miss_factor: roundTo(Math.exp(median(logErrs)), 2),
    within_2x_pct: roundTo((within / pairs.length) * 100, 1),
    tested: pairs.length,
  };
}

// Five-fold cross-validation: fold is the slug hash modulo 5. Each fold
// is priced out of fold from its own fold fit — including that fold's own
// training median age for the unknown-age fallback, which is what makes
// the round-two age audit row land on its target. The residuals use the
// UNROUNDED fitted value (log actual minus log predicted), which is what
// makes the conformal coverage land on its target.
export function fiveFold(
  train: Obs[],
  termIds: string[],
  medianAge: number,
): { summary: Scored; residuals: Map<string, number>; pairs: { pred: number; actual: number }[] } {
  const pairs: { pred: number; actual: number }[] = [];
  const residuals = new Map<string, number>();
  for (let fold = 0; fold < 5; fold++) {
    const tr = train.filter((o) => slugHash(o.p.slug) % 5 !== fold);
    const te = train.filter((o) => slugHash(o.p.slug) % 5 === fold);
    if (tr.length === 0 || te.length === 0) continue;
    const foldAges = tr.map((o) => o.age).filter((a): a is number => a !== null);
    const foldMedianAge = foldAges.length === 0 ? 365 : median(foldAges);
    const fit = fitSpec(tr, termIds, foldMedianAge);
    for (const obs of te) {
      const pr = priceWithFit(fit, obs, undefined, foldMedianAge);
      pairs.push({ pred: pr.fitted, actual: obs.p.mcap_usd as number });
      residuals.set(obs.p.slug, Math.log(obs.p.mcap_usd as number) - Math.log(pr.fittedRaw));
    }
  }
  return { summary: scorePairs(pairs), residuals, pairs };
}

// Slug-hash half split: train on one parity of the slug hash, test on
// the other, both ways, and pool the pairs.
export function halfSplit(train: Obs[], termIds: string[], medianAge: number): Scored {
  const pairs: { pred: number; actual: number }[] = [];
  for (let side = 0; side < 2; side++) {
    const tr = train.filter((o) => slugHash(o.p.slug) % 2 === side);
    const te = train.filter((o) => slugHash(o.p.slug) % 2 !== side);
    if (tr.length === 0 || te.length === 0) continue;
    const fit = fitSpec(tr, termIds, medianAge);
    for (const obs of te) {
      const pr = priceWithFit(fit, obs, undefined, medianAge);
      pairs.push({ pred: pr.fitted, actual: obs.p.mcap_usd as number });
    }
  }
  return scorePairs(pairs);
}

// Walk-forward: training observations with a known listing date, sorted
// by that date, split at the floor of half the count; fit the older half
// and price the newer half. The sort comparison is exactly as specified:
// an observation sorts before another when its date is strictly earlier;
// when the left date is NOT strictly earlier, the left observation sorts
// after the right one — including when the two dates are equal.
export function walkForward(train: Obs[], termIds: string[], medianAge: number): Scored {
  const known = train.filter((o) => o.p.listed_at !== null);
  const sorted = [...known].sort((a, b) =>
    (a.p.listed_at as string) < (b.p.listed_at as string) ? -1 : 1,
  );
  const cut = Math.floor(sorted.length / 2);
  const older = sorted.slice(0, cut);
  const newer = sorted.slice(cut);
  if (older.length === 0 || newer.length === 0) {
    return { median_ape: 0, typical_miss_factor: 0, within_2x_pct: 0, tested: 0 };
  }
  const fit = fitSpec(older, termIds, medianAge);
  const pairs = newer.map((obs) => {
    const pr = priceWithFit(fit, obs, undefined, medianAge);
    return { pred: pr.fitted, actual: obs.p.mcap_usd as number };
  });
  return scorePairs(pairs);
}

// Leave-one-category-out: for each category in the training set, train
// outside it and price inside it; the held-out category's factor reads
// as 1 because that fit never saw it.
export function leaveOneCategoryOut(train: Obs[], termIds: string[], medianAge: number): Scored {
  const pairs: { pred: number; actual: number }[] = [];
  const cats = [...new Set(train.map((o) => displayCategory(o.p)))];
  for (const cat of cats) {
    const tr = train.filter((o) => displayCategory(o.p) !== cat);
    const te = train.filter((o) => displayCategory(o.p) === cat);
    if (tr.length === 0 || te.length === 0) continue;
    const fit = fitSpec(tr, termIds, medianAge);
    for (const obs of te) {
      const pr = priceWithFit(fit, obs, undefined, medianAge);
      pairs.push({ pred: pr.fitted, actual: obs.p.mcap_usd as number });
    }
  }
  return scorePairs(pairs);
}

// ---------- term admission: the two-test gate ----------

export interface AuditRow {
  term: string;
  label: string;
  base_ape: number;
  tested_ape: number;
  delta_pct: number;
  temporal_base_ape: number;
  temporal_tested_ape: number;
  temporal_delta_pct: number;
  adopted: boolean;
  note: string;
}

const PLACEBO_NOTE =
  "control: a scramble of the slug hash, carrying no information; tested once against the plain line and never shipped, whatever it scores";

function auditDelta(tested: number, base: number): number {
  if (base === 0) return 0;
  return roundTo(((tested - base) / base) * 100, 2);
}

function testCandidate(
  train: Obs[],
  spec: string[],
  baseFive: number,
  baseWalk: number,
  medianAge: number,
  note: string,
): AuditRow {
  const term = spec[spec.length - 1];
  const five = fiveFold(train, spec, medianAge).summary.median_ape;
  const walk = walkForward(train, spec, medianAge).median_ape;
  const fiveR = roundTo(five, 4);
  const walkR = roundTo(walk, 4);
  const baseFiveR = roundTo(baseFive, 4);
  const baseWalkR = roundTo(baseWalk, 4);
  return {
    term,
    label: TERM_LABELS[term] ?? term,
    base_ape: baseFiveR,
    tested_ape: fiveR,
    delta_pct: auditDelta(fiveR, baseFiveR),
    temporal_base_ape: baseWalkR,
    temporal_tested_ape: walkR,
    temporal_delta_pct: auditDelta(walkR, baseWalkR),
    adopted: false,
    note,
  };
}

// Greedy admission in at most two rounds. A term ships only when it
// lowers the held-out error on BOTH tests by more than a billionth.
export function admitTerms(
  train: Obs[],
  medianAge: number,
): { admitted: string[]; audit: AuditRow[]; fit: FitResult } {
  const audit: AuditRow[] = [];
  const plainFive = fiveFold(train, [], medianAge).summary.median_ape;
  const plainWalk = walkForward(train, [], medianAge).median_ape;
  // The placebo is tested once against the plain line and never adopted.
  audit.push(testCandidate(train, ["placebo"], plainFive, plainWalk, medianAge, PLACEBO_NOTE));

  const admitted: string[] = [];
  let curFive = plainFive;
  let curWalk = plainWalk;
  for (let round = 0; round < 2; round++) {
    let best: { term: string; five: number; walk: number; row: AuditRow } | null = null;
    const note = admitted.length === 0
      ? "tested against the plain line"
      : "tested against the line plus " + admitted.map((t) => TERM_LABELS[t]).join(", ");
    for (const cand of ["age", "chains", "growth"]) {
      if (admitted.includes(cand)) continue;
      const spec = [...admitted, cand];
      const row = testCandidate(train, spec, curFive, curWalk, medianAge, note);
      audit.push(row);
      const five = fiveFold(train, spec, medianAge).summary.median_ape;
      const walk = walkForward(train, spec, medianAge).median_ape;
      if (
        (best === null && five < curFive - 1e-9 && walk < curWalk - 1e-9) ||
        (best !== null && five < best.five - 1e-9 && walk < best.walk - 1e-9)
      ) {
        best = { term: cand, five, walk, row };
      }
    }
    if (best === null) break;
    best.row.adopted = true;
    admitted.push(best.term);
    curFive = best.five;
    curWalk = best.walk;
  }
  return { admitted, audit, fit: fitSpec(train, admitted, medianAge) };
}

// ---------- farm economics ----------

// Per-action gas cost by chain, in dollars. Any chain not listed costs
// $0.40 per action.
export const GAS: Record<string, number> = {
  Ethereum: 4.5, Solana: 0.02, "BNB Chain": 0.2, BSC: 0.2, Binance: 0.2,
  Avalanche: 0.25, Polygon: 0.02, Arbitrum: 0.12, Base: 0.05, Optimism: 0.08,
  "zkSync Era": 0.1, Linea: 0.08, Scroll: 0.08, Mantle: 0.05, Blast: 0.05,
  Mode: 0.05, Taiko: 0.08, Sonic: 0.05, Fantom: 0.05, Gnosis: 0.02, Celo: 0.02,
  Tron: 0.3, TON: 0.05, Sui: 0.02, Aptos: 0.02, Near: 0.02, Cosmos: 0.05,
  Bitcoin: 1.5, Hyperliquid: 0.05, "Hyperliquid L1": 0.05, Monad: 0.05,
  Plasma: 0.05, Berachain: 0.08, Tempo: 0.05, Ink: 0.05, BOB: 0.08,
  "World Chain": 0.05, Unichain: 0.05, Sei: 0.03, Movement: 0.03, Fuel: 0.05,
  Starknet: 0.1, Manta: 0.05, Zircuit: 0.05, Corn: 0.08, Eclipse: 0.02, Soon: 0.02,
};

export function gasFor(chain: string): number {
  return GAS[chain] ?? 0.4;
}

// The protocol's cheapest chain: start with the first chain and replace
// it whenever a later chain is strictly cheaper (ties keep the earlier
// chain). A protocol with no chains at all is routed through Ethereum.
export function cheapestChain(p: Protocol): string {
  if (p.chains.length === 0) return "Ethereum";
  let best = p.chains[0];
  for (const c of p.chains.slice(1)) {
    if (gasFor(c) < gasFor(best)) best = c;
  }
  return best;
}

export function capitalFor(tvl: number): number {
  if (tvl >= 5_000_000_000) return 500;
  if (tvl >= 1_000_000_000) return 250;
  if (tvl >= 250_000_000) return 150;
  if (tvl >= 50_000_000) return 100;
  if (tvl >= 10_000_000) return 50;
  return 25;
}

export function weeksFor(age: number | null): number {
  if (age === null) return 8;
  if (age < 180) return 10;
  if (age < 540) return 8;
  return 6;
}

export function farmersFor(fitted: number): number {
  return clamp(Math.round(fitted / 2500), 5000, 200000);
}

export interface Farm {
  capital_usd: number;
  weeks: number;
  entry_chain: string;
  total_cost_usd: number;
  expected_share_usd: number;
  expected_value_usd: number;
  ratio: number;
  verdict: string;
  effort_hours: number;
  usd_per_hour: number;
  breakeven_fdv_usd: number;
  farmers: number;
  fees_usd: number;
}

export function farmPlan(obs: Obs, price: Price): Farm {
  const p = obs.p;
  const entry = cheapestChain(p);
  const gas = gasFor(entry);
  const weeks = weeksFor(obs.age);
  let fees = 2 * gas + weeks * 2 * gas;
  if (p.chains.length > 1) {
    const others = p.chains.filter((c) => c !== entry);
    const secondGas = Math.min(...others.map((c) => gasFor(c)));
    fees += 2.5 + secondGas;
  }
  const hours = roundTo(1 + weeks * 0.34, 2);
  const total = roundTo(fees + hours * 5, 2);
  const floor = Math.max(
    Math.ceil((20 * gas) / 5) * 5,
    Math.ceil((2 * total) / 5) * 5,
  );
  const capital = Math.max(capitalFor(p.tvl_usd), floor);
  const farmers = farmersFor(price.fitted);
  const share = roundTo((price.fitted * 0.05) / farmers, 2);
  const value = roundTo(share * price.odds, 2);
  const ratio = total > 0 ? roundTo(value / total, 2) : 0;
  const verdict = ratio >= 3 ? "strong" : ratio >= 1 ? "worthwhile" : "thin";
  const perHour = roundTo((value - total) / hours, 2);
  const breakeven = price.odds > 0 ? Math.round((total * farmers) / (0.05 * price.odds)) : 0;
  return {
    capital_usd: capital,
    weeks,
    entry_chain: entry,
    total_cost_usd: total,
    expected_share_usd: share,
    expected_value_usd: value,
    ratio,
    verdict,
    effort_hours: hours,
    usd_per_hour: perHour,
    breakeven_fdv_usd: breakeven,
    farmers,
    fees_usd: roundTo(fees, 2),
  };
}

// ---------- farm steps: the plan text per protocol ----------

function wholeDollars(v: number): string {
  return "$" + Math.round(v).toLocaleString("en-US");
}

function twoDollars(v: number): string {
  const sign = v < 0 ? "-" : "";
  const abs = Math.abs(v);
  const int = Math.floor(abs).toLocaleString("en-US");
  const frac = (abs - Math.floor(abs)).toFixed(2).slice(2);
  return sign + "$" + int + "." + frac;
}

function catHas(p: Protocol, ...words: string[]): boolean {
  const cat = (p.category ?? "").toLowerCase();
  return words.some((w) => cat.includes(w));
}

function coreAction(obs: Obs, farm: Farm): string {
  const p = obs.p;
  const cap = wholeDollars(farm.capital_usd);
  if (catHas(p, "lending", "cdp", "collateral")) {
    return "Supply " + cap + " in USDC as collateral, then borrow half of it against the position and re-supply the borrow so the wallet shows both sides of the market.";
  }
  if (catHas(p, "dex", "liquidity")) {
    return "Provide " + cap + " as liquidity to the protocol's deepest USDC pool, split evenly across both assets, and keep the LP position open.";
  }
  if (catHas(p, "derivatives", "perpetual")) {
    return "Deposit " + cap + " in USDC margin and trade one small hedged pair each week, half long and half short, so volume accrues without directional risk.";
  }
  if (catHas(p, "bridge", "canonical")) {
    return "Bridge " + cap + " in USDC through the protocol to " + farm.entry_chain + ", then put the bridged funds to work in one app on the far side instead of bridging straight back.";
  }
  if (catHas(p, "staking", "restaking")) {
    return "Stake " + cap + " of the chain's staking asset through the protocol and hold the receipt token in the same wallet for the whole run.";
  }
  if (catHas(p, "curator", "allocator", "yield")) {
    return "Deposit " + cap + " into a vault of the protocol and keep the vault shares untouched so the deposit ages in the protocol's snapshots.";
  }
  if (catHas(p, "rwa")) {
    return "Mint " + cap + " of the protocol's yield-bearing asset through its own app and hold it, never routing the mint through an aggregator.";
  }
  if (catHas(p, "prediction")) {
    return "Fund the wallet with " + cap + " and take one position in each of the three most liquid markets.";
  }
  if (catHas(p, "insurance")) {
    return "Buy " + cap + " of cover for the longest term offered and keep the policy active.";
  }
  if (catHas(p, "stable")) {
    return "Mint or deposit " + cap + " of the stable asset through the protocol and hold the balance in the farming wallet.";
  }
  return "Deposit " + cap + " in USDC into the protocol through its own app and keep the position open for the whole run.";
}

function weeklyVerb(p: Protocol): string {
  if (catHas(p, "lending")) return "one health-factor check and one small top-up of collateral";
  if (catHas(p, "dex", "liquidity")) return "one fee claim and one small rebalance of the LP range";
  if (catHas(p, "derivatives", "perpetual")) return "one hedged pair trade and one margin top-up";
  if (catHas(p, "curator", "allocator", "yield")) return "one vault statement check and one small additional deposit";
  if (catHas(p, "prediction")) return "one new market position and one settlement claim";
  return "one deposit and one smaller interaction";
}

function rewardSurface(p: Protocol): string {
  if (catHas(p, "curator", "allocator", "yield")) return "rewards dashboard";
  if (catHas(p, "derivatives", "perpetual")) return "rewards page";
  if (catHas(p, "prediction")) return "rewards page";
  if (catHas(p, "dex", "liquidity")) return "incentives page";
  if (catHas(p, "lending", "cdp")) return "rewards page";
  return "points or rewards page";
}

function trendSentence(change: number | null): string {
  if (change === null) {
    return "Its weekly TVL change is unrecorded in the snapshot, so keep the cadence flat.";
  }
  const x = Math.abs(change).toFixed(1);
  if (change >= 10) {
    return "Its TVL grew by " + x + "% this week, so front-load the bigger actions into the first half of the run while the growth lasts.";
  }
  if (change >= 0) {
    return "Its TVL grew by " + x + "% this week, so keep the cadence even across the run.";
  }
  return "Its TVL fell by " + x + "% this week, so keep actions small and steady rather than chasing a shrinking protocol.";
}

export function farmSteps(obs: Obs, farm: Farm, price: Price): string[] {
  const p = obs.p;
  const gas = gasFor(farm.entry_chain);
  const multi = p.chains.length > 1;
  const young = obs.age !== null && obs.age < 180;
  const foldHold = !multi && young;
  const steps: string[] = [];

  // 1. Wallet setup.
  let s1 = "Open a fresh wallet just for " + p.name + ", fund it with " + wholeDollars(farm.capital_usd) +
    " plus gas, and keep the seed phrase offline — never reuse it on another farm. Funding and approval cost about " +
    twoDollars(2 * gas) + " in gas and take 10 minutes, once. ";
  if (multi) {
    s1 += "Route through " + farm.entry_chain + " — the cheapest of its " + p.chains.length +
      " chains at " + twoDollars(gas) + " per action.";
  } else {
    s1 += "It runs on " + farm.entry_chain + ".";
  }
  steps.push(s1);

  // 2. Core action.
  steps.push(coreAction(obs, farm) + " Setting it up costs the capital plus about " +
    twoDollars(2 * gas) + " in gas and takes 20 minutes to set up.");

  // 3. Second chain or deepening.
  if (multi) {
    const others = p.chains.filter((c) => c !== farm.entry_chain);
    let second = others[0];
    for (const c of others.slice(1)) {
      if (gasFor(c) < gasFor(second)) second = c;
    }
    steps.push("Repeat a smaller position on " + second + " — bridge half the capital (" +
      wholeDollars(farm.capital_usd / 2) + ") across and open the same kind of position, so the wallet is active on two of the protocol's chains. Bridging and gas cost about " +
      twoDollars(2.5 + gasFor(second)) + " in fees and take 25 minutes, once.");
  } else {
    steps.push("Deepen the same position once in week two by adding half the capital (" +
      wholeDollars(farm.capital_usd / 2) + ") more on " + farm.entry_chain +
      ", so the wallet's balance grows the way a real user's would instead of sitting flat. It costs half the capital plus about " +
      twoDollars(gas) + " in gas and takes 10 minutes, once.");
  }

  // 4. Weekly cadence.
  let s4 = "Every week for " + farm.weeks + " weeks, make two qualifying actions from the protocol's own app: " +
    weeklyVerb(p) + ". " + trendSentence(p.change_7d) + " Each week costs about " + twoDollars(2 * gas) +
    " in gas and takes 15 minutes a week.";
  if (foldHold) {
    s4 += " Hold the position untouched between actions, so the wallet appears in at least " + farm.weeks + " weekly snapshots.";
  }
  steps.push(s4);

  // 5. Hold (only when not folded into step 4).
  if (!foldHold) {
    if (multi) {
      steps.push("Hold both positions for the full " + farm.weeks + " weeks without withdrawing, so the wallet appears in at least " +
        farm.weeks + " weekly snapshots on two chains and is not filtered out as a one-day farm; the capital stays locked in the positions. Time: the full " +
        farm.weeks + " weeks.");
    } else {
      steps.push("Hold the single position for the full " + farm.weeks + " weeks without withdrawing, so the wallet appears in at least " +
        farm.weeks + " weekly snapshots and is not filtered out as a one-day farm; the capital stays locked in the position. Time: the full " +
        farm.weeks + " weeks.");
    }
  }

  // 6. Weekly check.
  steps.push("Each week, open the protocol's own " + rewardSurface(p) +
    " from the link its app publishes, record the balance in a farm log, and claim nothing from any link sent by message or social post. Checking costs nothing, and never pay a fee to claim. Time: 5 minutes a week.");

  // 7. Verdict.
  const r1 = farm.ratio.toFixed(1);
  const verdictSentence = farm.verdict === "strong"
    ? "At " + r1 + " times its cost in odds-weighted value, the plan is worth running at full size."
    : farm.verdict === "worthwhile"
      ? "At " + r1 + " times its cost in odds-weighted value, the plan clears its cost at this size and no larger."
      : "At " + r1 + " times its cost in odds-weighted value, the plan does not cover its cost; run one wallet at the capital floor for the first two weeks only, then stop unless the fitted value rises.";
  steps.push(farm.weeks + " weeks at " + wholeDollars(farm.capital_usd) + " via " + farm.entry_chain +
    " cost about " + twoDollars(farm.total_cost_usd) + " all in. If the protocol launches at " + wholeDollars(price.fitted) +
    ", one of an estimated " + farm.farmers.toLocaleString("en-US") + " qualifying wallets sees about " +
    twoDollars(farm.expected_share_usd) + ", which the board's launch odds (" + Math.round(price.odds * 100) +
    "%) weight to " + twoDollars(farm.expected_value_usd) + " — " + twoDollars(farm.usd_per_hour) +
    " per hour of effort. " + verdictSentence + " Break-even at a " + wholeDollars(farm.breakeven_fdv_usd) +
    " launch. Time: the full " + farm.weeks + " weeks.");

  return steps;
}

// ---------- board assembly ----------

export interface BoardRow {
  rank: number;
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
  token_status: string;
  on_watchlist: boolean;
  age_days: number | null;
  implied_value_usd: number;
  model: {
    size_multiple: number;
    category_factor: number;
    term_adjustment: number;
    growth_adjustment: number;
    launch_odds: number;
    fitted_fdv_usd: number;
    value_low_usd: number;
    value_high_usd: number;
    age_days: number | null;
  };
  farm: {
    capital_usd: number;
    weeks: number;
    entry_chain: string;
    total_cost_usd: number;
    expected_share_usd: number;
    expected_value_usd: number;
    ratio: number;
    verdict: string;
    effort_hours: number;
    usd_per_hour: number;
    breakeven_fdv_usd: number;
  };
  farm_steps: string[];
}

export interface BoardResult {
  as_of: string;
  source: string;
  floor_usd: number;
  accounting: { total: number; tokened: number; ranked: number; aside: Record<string, number> };
  fit: FitResult;
  admitted: string[];
  audit: AuditRow[];
  medianAge: number;
  trainSize: number;
  validation: { half: Scored; fivefold: Scored; temporal: Scored; category_holdout: Scored };
  fivefold: Scored;
  half: Scored;
  temporal: Scored;
  category_holdout: Scored;
  verdicts: { strong: number; worthwhile: number; thin: number };
  conformal: Conformal;
  rows: BoardRow[];
  live: { slug: string; name: string; category: string | null; chains: string[]; tvl_usd: number; mcap_usd: number | null; change_7d: number | null; mcap_tvl: number | null }[];
  ledger: Record<string, unknown>;
  dataset: Record<string, unknown>;
}

const AGE_BANDS = [
  { label: "under 6 months", test: (a: number | null) => a !== null && a < 180 },
  { label: "6 to 18 months", test: (a: number | null) => a !== null && a >= 180 && a < 540 },
  { label: "18 to 36 months", test: (a: number | null) => a !== null && a >= 540 && a < 1080 },
  { label: "over 36 months", test: (a: number | null) => a !== null && a >= 1080 },
  { label: "age unknown", test: (a: number | null) => a === null },
];

export function assembleBoard(snapshot: Snapshot): BoardResult {
  const all: Obs[] = snapshot.protocols.map((p) => ({ p, age: ageDays(p.listed_at, snapshot.as_of) }));
  const watchSet = new Set(snapshot.watchlist);

  // Accounting: tokened, ranked, and set aside, by reason.
  let tokenedCount = 0;
  const aside: Record<string, number> = {};
  const candidates: Obs[] = [];
  for (const obs of all) {
    const reason = asideReason(obs.p);
    if (reason === null) {
      candidates.push(obs);
    } else if (reason === "tokened") {
      tokenedCount++;
    } else {
      aside[reason] = (aside[reason] ?? 0) + 1;
    }
  }
  const asideTotal = Object.values(aside).reduce((s, n) => s + n, 0);
  const accounting = { total: all.length, tokened: tokenedCount, ranked: candidates.length, aside };

  // Training set: tokened protocols with a market cap and a TVL.
  const train = all.filter((o) => isTokened(o.p) && (o.p.mcap_usd ?? 0) > 0 && o.p.tvl_usd > 0);
  const trainAges = train.map((o) => o.age).filter((a): a is number => a !== null);
  const medianAge = trainAges.length === 0 ? 365 : median(trainAges);

  // The two-test admission gate, then the final fit.
  const { admitted, audit, fit } = admitTerms(train, medianAge);

  // Five-fold out-of-fold residuals feed the conformal band.
  const five = fiveFold(train, admitted, medianAge);
  const conformal = buildConformal(train, five.residuals);
  fit.interval = conformal;

  const validation = {
    half: halfSplit(train, admitted, medianAge),
    fivefold: five.summary,
    temporal: walkForward(train, admitted, medianAge),
    category_holdout: leaveOneCategoryOut(train, admitted, medianAge),
  };

  const survival = buildSurvival(all, medianAge);

  // Ranked rows: price, farm, steps; sort by implied value, then TVL,
  // then slug; rank from 1.
  const priced = candidates.map((obs) => {
    const price = priceWithFit(fit, obs, survival, medianAge);
    const farm = farmPlan(obs, price);
    const steps = farmSteps(obs, farm, price);
    return { obs, price, farm, steps };
  });
  priced.sort((a, b) =>
    b.price.implied - a.price.implied ||
    b.obs.p.tvl_usd - a.obs.p.tvl_usd ||
    (a.obs.p.slug < b.obs.p.slug ? -1 : a.obs.p.slug > b.obs.p.slug ? 1 : 0),
  );
  const rows: BoardRow[] = priced.map((item, i) => {
    const { obs, price, farm, steps } = item;
    return {
      rank: i + 1,
      slug: obs.p.slug,
      name: obs.p.name,
      category: obs.p.category,
      chains: obs.p.chains,
      tvl_usd: obs.p.tvl_usd,
      change_7d: obs.p.change_7d,
      mcap_usd: obs.p.mcap_usd,
      listed_at: obs.p.listed_at,
      gecko_id: obs.p.gecko_id,
      symbol: obs.p.symbol,
      token_status: "pre-token",
      on_watchlist: watchSet.has(obs.p.slug),
      age_days: obs.age,
      implied_value_usd: price.implied,
      model: {
        size_multiple: roundTo(price.sizeMultiple, 4),
        category_factor: roundTo(price.categoryFactor, 4),
        term_adjustment: roundTo(price.termAdjustment, 4),
        growth_adjustment: roundTo(price.growthAdjustment, 4),
        launch_odds: roundTo(price.odds, 4),
        fitted_fdv_usd: price.fitted,
        value_low_usd: price.valueLow,
        value_high_usd: price.valueHigh,
        age_days: obs.age,
      },
      farm: {
        capital_usd: farm.capital_usd,
        weeks: farm.weeks,
        entry_chain: farm.entry_chain,
        total_cost_usd: farm.total_cost_usd,
        expected_share_usd: farm.expected_share_usd,
        expected_value_usd: farm.expected_value_usd,
        ratio: farm.ratio,
        verdict: farm.verdict,
        effort_hours: farm.effort_hours,
        usd_per_hour: farm.usd_per_hour,
        breakeven_fdv_usd: farm.breakeven_fdv_usd,
      },
      farm_steps: steps,
    };
  });

  // Live tokens: tokened protocols excluding CEX, top 24 by market cap.
  const live = all
    .filter((o) => isTokened(o.p) && o.p.category !== "CEX")
    .sort((a, b) =>
      (b.p.mcap_usd ?? 0) - (a.p.mcap_usd ?? 0) || b.p.tvl_usd - a.p.tvl_usd,
    )
    .slice(0, 24)
    .map((o) => ({
      slug: o.p.slug,
      name: o.p.name,
      category: o.p.category,
      chains: o.p.chains,
      tvl_usd: o.p.tvl_usd,
      mcap_usd: o.p.mcap_usd,
      change_7d: o.p.change_7d,
      mcap_tvl: o.p.mcap_usd === null || o.p.tvl_usd <= 0
        ? null
        : roundTo(o.p.mcap_usd / o.p.tvl_usd, 4),
    }));

  // Anchors: the training protocols, in-sample fitted values.
  const anchors = [...train]
    .sort((a, b) => (b.p.mcap_usd as number) - (a.p.mcap_usd as number))
    .map((obs) => ({
      slug: obs.p.slug,
      name: obs.p.name,
      tvl_usd: obs.p.tvl_usd,
      actual_mcap_usd: obs.p.mcap_usd as number,
      fitted_fdv_usd: priceWithFit(fit, obs, survival, medianAge).fitted,
    }));

  // Ledger.
  const categories = [...fit.catFactors.entries()]
    .map(([category, v]) => ({ category, factor: roundTo(v.factor, 4), train_n: v.train_n }))
    .sort((a, b) => b.train_n - a.train_n || (a.category < b.category ? -1 : a.category > b.category ? 1 : 0));
  const growthLabels = ["down over 10%", "down 0 to 10%", "up 0 to 10%", "up over 10%"];
  const growth = fit.growth.map((g, i) => ({ label: growthLabels[i], factor: roundTo(g.factor, 4), train_n: g.train_n }));
  const ageOdds = AGE_BANDS.map((band) => {
    const members = all.filter((o) => band.test(o.age));
    const tokened = members.filter((o) => isTokened(o.p)).length;
    const meanSurv = members.length === 0
      ? 0
      : members.reduce((s, o) => s + survival.at(o.age), 0) / members.length;
    const raw = survival.mean === 0 ? 1 : meanSurv / survival.mean;
    const w = members.length / (members.length + 20);
    return {
      label: band.label,
      n: members.length,
      tokened,
      survival: roundTo(meanSurv, 4),
      multiplier: roundTo(1 + (raw - 1) * w, 4),
    };
  });
  const verdictCounts = { strong: 0, worthwhile: 0, thin: 0 };
  for (const r of rows) {
    if (r.farm.verdict === "strong") verdictCounts.strong++;
    else if (r.farm.verdict === "worthwhile") verdictCounts.worthwhile++;
    else verdictCounts.thin++;
  }
  const nonIncreasing = rows.every((r, i) => i === 0 || r.implied_value_usd <= rows[i - 1].implied_value_usd);
  const covered = rows.filter((r) => r.on_watchlist).length;
  const atCeiling = rows.filter((r) => r.model.launch_odds >= 0.98).length;
  const selfChecks = [
    "Accounting reconciles: " + tokenedCount + " tokened + " + candidates.length + " ranked + " + asideTotal + " set aside = " + all.length + " protocols.",
    "Watchlist coverage: " + covered + " of the " + snapshot.watchlist.length + " watchlist slugs are on the board.",
    "Board order: implied values are non-increasing down the ranks — " + (nonIncreasing ? "verified" : "FAILED") + ".",
    "Conformal coverage: " + conformal.coveragePct + "% of held-out anchors sit inside their published 80% band (target 80%).",
    "Farm verdicts: " + verdictCounts.strong + " strong, " + verdictCounts.worthwhile + " worthwhile, " + verdictCounts.thin + " thin.",
    "Launch odds at the 98% ceiling: " + atCeiling + " of the board's rows have launch odds at or above 0.98.",
    "The fit trained on " + train.length + " of the " + tokenedCount + " tokened protocols — the ones carrying a market cap.",
  ];
  const ledger: Record<string, unknown> = {
    terms_adopted: admitted.map((t, i) => ({ label: TERM_LABELS[t], coef: roundTo(fit.coefs[i], 4) })),
    term_audit: audit,
    growth_factors_active: !admitted.includes("growth"),
    categories,
    growth,
    age_odds: ageOdds,
    validation: {
      half: validation.half,
      fivefold: validation.fivefold,
      temporal: validation.temporal,
      category_holdout: validation.category_holdout,
      typical_miss_factor: validation.fivefold.typical_miss_factor,
      within_2x_pct: validation.fivefold.within_2x_pct,
    },
    interval: {
      coverage: "80% split-conformal band from out-of-fold errors",
      realized_coverage_pct: conformal.coveragePct,
      global_low_mult: roundTo(Math.exp(conformal.globalLow), 2),
      global_high_mult: roundTo(Math.exp(conformal.globalHigh), 2),
    },
    anchors,
    self_checks: selfChecks,
  };

  const result: BoardResult = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    accounting,
    fit,
    admitted,
    audit,
    medianAge,
    trainSize: train.length,
    validation,
    fivefold: validation.fivefold,
    half: validation.half,
    temporal: validation.temporal,
    category_holdout: validation.category_holdout,
    verdicts: verdictCounts,
    conformal,
    rows,
    live,
    ledger,
    dataset: {},
  };
  result.dataset = buildDataset(snapshot, result);
  return result;
}

// ---------- dashboard dataset ----------

export function buildDataset(snapshot: Snapshot, board: BoardResult): Record<string, unknown> {
  const { fit } = board;
  const source = /^[a-z][a-z0-9+.-]*:\/\//i.test(snapshot.source)
    ? snapshot.source.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "")
    : snapshot.source;
  const categoryFactor: Record<string, number> = {};
  for (const [cat, v] of fit.catFactors) categoryFactor[cat] = roundTo(v.factor, 4);
  return {
    as_of: snapshot.as_of,
    source,
    floor_usd: snapshot.floor_usd,
    model_version: "launch-radar-5",
    fit: {
      train_size: board.trainSize,
      reference_multiple: roundTo(Math.exp(fit.intercept + fit.slope * Math.log(100_000_000)) / 100_000_000, 4),
      slope: fit.slope,
      intercept: fit.intercept,
      coef: board.admitted.map((t, i) => ({ term: t, value: fit.coefs[i] })),
      median_age: board.medianAge,
      category_factor: categoryFactor,
      growth_adjustment: fit.growth.map((g) => roundTo(g.factor, 4)),
      term_clamp_mult: 3,
      validation_median_ape: board.validation.fivefold.median_ape,
      validation_within_2x_pct: board.validation.fivefold.within_2x_pct,
      validation_tested: board.validation.fivefold.tested,
      typical_miss_factor: board.validation.fivefold.typical_miss_factor,
      conformal_coverage_pct: board.conformal.coveragePct,
      global_launch_rate: roundTo(board.accounting.tokened / board.accounting.total, 4),
    },
    accounting: board.accounting,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.rows.length,
    rows: board.rows,
    live: board.live,
    ledger: board.ledger,
  };
}

// Assemble the dataset from either (snapshot, board) or a board alone
// (the board carries the snapshot's header fields).
export function assembleDataset(a: Snapshot | BoardResult, b?: BoardResult): Record<string, unknown> {
  if (b !== undefined) return buildDataset(a as Snapshot, b);
  const board = a as BoardResult;
  if (board.dataset !== undefined && Object.keys(board.dataset).length > 0) return board.dataset;
  const snapshot: Snapshot = {
    as_of: board.as_of,
    source: board.source,
    floor_usd: board.floor_usd,
    protocols: [],
    watchlist: [],
  };
  return buildDataset(snapshot, board);
}

export const buildBoard = assembleBoard;

export function buildRadar(snapshot: Snapshot): { board: BoardResult; dataset: Record<string, unknown> } {
  const board = assembleBoard(snapshot);
  return { board, dataset: board.dataset };
}
