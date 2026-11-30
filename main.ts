// Launch Radar v4 — entrypoint.
//
// Reads the sealed snapshot, fits the model, writes the ranked board,
// the dashboard data, the dashboard and screenshots, and the dossier
// last. Paths are resolved from this file's own location; outputs go
// only to the output directory. Never a bare relative path.

import { readFileSync, writeFileSync, mkdirSync, readdirSync, copyFileSync, lstatSync } from "node:fs";
import { join, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDossier } from "./vendor/makefun-board.ts";
import { parseSnapshot, buildBoard } from "./lib/model.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCREENSHOT_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function fail(message: string, code: number): never {
  console.error(`launch-radar: ${message}`);
  process.exit(code);
}

function flagValue(argv: string[], name: string): string | null {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === name && i + 1 < argv.length) return argv[i + 1]!;
    if (a.startsWith(name + "=")) return a.slice(name.length + 1);
  }
  return null;
}

function copyTree(srcDir: string, dstDir: string): string[] {
  mkdirSync(dstDir, { recursive: true });
  const copied: string[] = [];
  const walk = (src: string, dst: string): void => {
    for (const entry of readdirSync(src, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const s = join(src, entry.name);
      const d = join(dst, entry.name);
      if (entry.isDirectory()) {
        walk(s, d);
      } else if (entry.isFile()) {
        mkdirSync(dirname(d), { recursive: true });
        copyFileSync(s, d);
        copied.push(entry.name);
      }
    }
  };
  walk(srcDir, dstDir);
  return copied;
}

function main(): void {
  const argv = process.argv.slice(2);
  const inputArg = flagValue(argv, "--input");
  const outputArg = flagValue(argv, "--output");
  const inputPath = inputArg === null ? "/input/snapshot.json" : inputArg;
  const outDir = outputArg === null ? process.env.MAKEFUN_OUTPUT_DIR ?? "/output" : outputArg;
  const snapshotFile = inputPath.endsWith(".json") ? inputPath : join(inputPath, "snapshot.json");

  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(snapshotFile, "utf8"));
  } catch {
    fail(`cannot read snapshot at ${snapshotFile}`, 2);
  }
  let snapshot;
  try {
    snapshot = parseSnapshot(raw);
  } catch (err) {
    fail(`invalid snapshot: ${(err as Error).message}`, 2);
  }

  const built = buildBoard(snapshot);
  const rows = built.rows;

  // The board gate: refuse our own board when it cannot be a ranking.
  const watch = new Set(snapshot.watchlist);
  const gateProblems: string[] = [];
  if (rows.length < 100 || rows.length > 4000) gateProblems.push(`board has ${rows.length} rows`);
  for (const slug of watch) {
    if (!rows.some((r) => r.slug === slug)) gateProblems.push(`watchlist slug ${slug} is missing`);
  }
  rows.forEach((r, i) => {
    if (r.rank !== i + 1) gateProblems.push(`rank ${r.rank} is out of place at position ${i + 1}`);
    if (i > 0 && r.implied_value_usd > rows[i - 1]!.implied_value_usd) {
      gateProblems.push(`implied value rises at rank ${r.rank}`);
    }
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100000000000000) {
      gateProblems.push(`row ${r.slug} has an invalid implied value`);
    }
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      gateProblems.push(`row ${r.slug} has ${r.farm_steps.length} farm steps`);
    }
    for (const s of r.farm_steps) {
      if (s.trim().length < 20 || s.trim().length > 600) {
        gateProblems.push(`row ${r.slug} has a farm step of ${s.trim().length} characters`);
      }
    }
  });
  if (rows.length >= 2 && rows[0]!.implied_value_usd === rows[rows.length - 1]!.implied_value_usd) {
    gateProblems.push("first and last rows share one implied value");
  }
  if (gateProblems.length > 0) fail(`board refused: ${gateProblems[0]}`, 1);

  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "board.json"), JSON.stringify({ rows }, null, 2) + "\n", "utf8");
  writeFileSync(join(outDir, "data.js"), `window.RADAR = ${JSON.stringify(built.dataset)};\n`, "utf8");

  const dashFiles = copyTree(join(HERE, "dashboard"), join(outDir, "dashboard"));

  const shotsDir = join(HERE, "screenshots");
  const shotNames = readdirSync(shotsDir, { withFileTypes: true })
    .filter((e) => e.isFile() && !e.name.startsWith("."))
    .map((e) => e.name);
  if (shotNames.length < 3) fail(`screenshots/ holds ${shotNames.length} images, fewer than 3`, 1);
  for (const name of shotNames) {
    if (!SCREENSHOT_NAME.test(name)) fail(`screenshot name ${name} is refused`, 1);
  }
  const shots = copyTree(shotsDir, join(outDir, "screenshots"));

  let dossier: Uint8Array;
  try {
    dossier = buildDossier(outDir, {
      text_max_bytes: 65536,
      screenshots: { max: 4, max_bytes: 524288 },
      dashboard: { max_files: 400, max_bytes: 4 * 1024 * 1024 },
    });
  } catch (err) {
    fail(`dossier refused: ${(err as Error).message}`, 1);
  }
  writeFileSync(join(outDir, "dossier.json"), dossier);

  const asideTotal = Object.values(built.accounting.aside).reduce((a, b) => a + b, 0);
  console.log(
    `Snapshot ${snapshot.as_of}: ${built.accounting.total} protocols — ${built.accounting.tokened} tokened, ${built.accounting.ranked} pre-token ranked, ${asideTotal} set aside.`,
  );
  const fitLine = built.dataset["fit"] as { train_size: number; reference_multiple: number };
  console.log(
    `Fit trained on ${fitLine.train_size} market caps: reference multiple ${fitLine.reference_multiple} at $100M TVL, five-fold median error ${Math.round(built.fivefold.median_ape * 100)}%, within 2× ${built.fivefold.within_2x_pct}%.`,
  );
  console.log(
    `Conformal coverage ${built.conformal.coveragePct}% (target 80%); farm verdicts ${built.verdicts.strong} strong / ${built.verdicts.worthwhile} worthwhile / ${built.verdicts.thin} thin.`,
  );
  console.log(
    `Wrote board.json (${rows.length} rows), data.js, dashboard/ (${dashFiles.length} files), screenshots/ (${shots.length} images), dossier.json into ${outDir}.`,
  );
}

main();
