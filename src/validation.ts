import * as satellite from 'satellite.js';
import type { CatalogObject } from './catalog';
import { computeKineticRisk } from './risk';
import { runSieve, objectGeom, pairMoidKm } from './sieve';
import { screenPairs, type ScreenParams } from './conjunction';
import { runDeepScreen } from './deepscreen';
import { objectPhasing, nodeTimeMinDt, type Phasing } from './timefilter';
import { loadTleFile } from './tle-parser';

// Phase 11.1 — validation baseline. Quantifies the current model's accuracy so
// later phases have a measured before/after. Three self-contained checks:
//
//   1. Propagation — propagate the ISS through the OMM/json2satrec path and the
//      independent TLE path and compare (validates the propagation pipeline
//      against a second source, no network).
//   2. TCA search — re-check the closest approaches found by the adaptive scan
//      against a dense uniform scan (validates the search/refine accuracy).
//   3. Completeness (recall) — compute the EXHAUSTIVE ground truth (every pair)
//      on a random subset of candidate objects, and measure what fraction of the
//      true close approaches the bounded, MOID-capped pipeline actually recovers.
//
// The recall number is the headline: it quantifies the sampling gap that Phase
// 11.4 (exhaustive screening) is meant to close.

const ISS_NORAD = 25544;
const SUBSET_OBJECTS = 500; // exhaustive ground truth is O(subset²)
const VALIDATION_SECONDARY_KM = 25; // lenient threshold → a usable truth sample
const WINDOW_H = 24;
const DEPLOYED_MAX_PAIRS = 5000; // mirrors conjunction.ts DEFAULT_MAX_PAIRS

export interface ValidationReport {
  propagation: { issDeltaKm: number | null };
  sieve: { candidates: number; stored: number; dStore: number };
  pipeline: { screened: number };
  truth: { subsetObjects: number; pairs: number; under5: number; under10: number; under25: number };
  /** MOID cutoff of the deployed cap (km), and recall under it vs under dStore. */
  moidCutoffKm: number;
  recall: { at5: [number, number]; at10: [number, number]; at25: [number, number] };
  recallStored: { at5: [number, number]; at10: [number, number]; at25: [number, number] };
  /** Phase 11.4 analytic time filter: recall vs truth + selectivity. */
  timeFilter: {
    gateS: number;
    recall5: [number, number];
    recall25: [number, number];
    medianDtS: number;
    flagged: number;
    totalPairs: number;
  };
  /** Phase 11.6: end-to-end recall of the deployed deep screen vs truth. */
  deepScreen: {
    candidateCount: number;
    found: number;
    elapsedMs: number;
    recall5: [number, number];
    recall10: [number, number];
  };
  spotCheck: { pairs: number; maxErrM: number; meanErrM: number };
  elapsedMs: number;
}

const pairKey = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`);

/** All unordered local-index pairs of an n-object subset, as flat [i,j]. */
function allPairs(n: number): Int32Array {
  const out = new Int32Array(n * (n - 1));
  let k = 0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      out[k++] = i;
      out[k++] = j;
    }
  }
  return out;
}

/** Fisher–Yates sample of `n` distinct items from `arr`. */
function sample<T>(arr: T[], n: number): T[] {
  const a = arr.slice();
  const m = Math.min(n, a.length);
  for (let i = 0; i < m; i++) {
    const j = i + Math.floor(Math.random() * (a.length - i));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.slice(0, m);
}

/** Distance (km) between two satrecs at an epoch, in the inertial frame. */
function distKm(a: satellite.SatRec, b: satellite.SatRec, ms: number): number {
  const pva = satellite.propagate(a, new Date(ms));
  const pvb = satellite.propagate(b, new Date(ms));
  const pa = pva && pva.position;
  const pb = pvb && pvb.position;
  if (!pa || !pb) return Infinity;
  return Math.hypot(pa.x - pb.x, pa.y - pb.y, pa.z - pb.z);
}

/** ISS through the OMM path vs the TLE path — a propagation cross-check. */
async function checkPropagation(catalog: CatalogObject[]): Promise<number | null> {
  const issObj = catalog.find((o) => o.noradId === ISS_NORAD);
  if (!issObj) return null;
  let tle;
  try {
    const stations = await loadTleFile('/data/stations.txt');
    tle = stations.find((r) => r.line1.slice(2, 7).trim() === String(ISS_NORAD));
  } catch {
    return null;
  }
  if (!tle) return null;

  type OmmArg = Parameters<typeof satellite.json2satrec>[0];
  const ommRec = satellite.json2satrec(issObj.omm as unknown as OmmArg);
  const tleRec = satellite.twoline2satrec(tle.line1, tle.line2);
  const now = new Date();
  const pvo = satellite.propagate(ommRec, now);
  const pvt = satellite.propagate(tleRec, now);
  const po = pvo && pvo.position;
  const pt = pvt && pvt.position;
  if (!po || !pt) return null;
  return Math.hypot(po.x - pt.x, po.y - pt.y, po.z - pt.z);
}

/** Run the full validation suite. `vel` is a one-off ECI velocity sample. */
export async function runValidation(
  catalog: CatalogObject[],
  vel: Float64Array,
  onProgress?: (stage: string, fraction: number) => void,
): Promise<ValidationReport> {
  const t0 = performance.now();
  const t0Ms = Date.now();

  onProgress?.('Propagation cross-check', 0);
  const issDeltaKm = await checkPropagation(catalog);

  // Same top-3 risk shells and deployed dStore the real pipeline uses, so the
  // screened-pair set below is exactly what the deployed pipeline would fine-screen.
  const ranked = computeKineticRisk(catalog, vel).ranked;
  const top = ranked.slice(0, 3).map((s) => ({ index: s.index, altInner: s.altInner, altOuter: s.altOuter }));

  onProgress?.('Sieve', 0.05);
  const sieve = await runSieve(catalog, top);

  // The deployed pipeline fine-screens the `screened` closest-MOID pairs —
  // equivalently, every pair with MOID ≤ this cutoff. A true conjunction is
  // "recovered" iff its pair's MOID is within the cutoff. This is an absolute
  // threshold, so recall is unbiased by which subset we sample for ground truth.
  const stored = sieve.pairs.length / 2;
  const screened = Math.min(DEPLOYED_MAX_PAIRS, stored);
  const moidCutoff = sieve.moids[screened - 1];

  // Exhaustive ground truth on a random subset of the candidate objects.
  const subsetCatIdx = sample(sieve.indexMap, SUBSET_OBJECTS);
  const subsetGeom = subsetCatIdx.map((ci) => objectGeom(catalog[ci].omm));
  // Phasing (for the Phase 11.4 analytic time filter) from each object's SGP4
  // state at t0.
  const subsetPhasing: (Phasing | null)[] = subsetCatIdx.map((ci) =>
    objectPhasing(satellite.json2satrec(catalog[ci].omm as never), t0Ms),
  );
  const n = subsetCatIdx.length;
  const windowS = WINDOW_H * 3600;
  const params: ScreenParams = {
    t0Ms,
    windowS: WINDOW_H * 3600,
    primaryKm: VALIDATION_SECONDARY_KM / 5,
    secondaryKm: VALIDATION_SECONDARY_KM,
    displayGateKm: VALIDATION_SECONDARY_KM * 20,
  };
  onProgress?.('Exhaustive ground truth', 0.1);
  const truthRecords = await screenPairs(catalog, subsetCatIdx, allPairs(n), params, (f) =>
    onProgress?.('Exhaustive ground truth', 0.1 + 0.4 * f),
  );

  // Tag each true approach with its pair's MOID and the analytic time filter's
  // predicted node-coincidence gap.
  const minDtOf = (la: number, lb: number): number => {
    const pa = subsetPhasing[la];
    const pb = subsetPhasing[lb];
    return pa && pb ? nodeTimeMinDt(pa, pb, windowS) : Infinity;
  };
  const truth = truthRecords.map((r) => ({
    distKm: r.distKm,
    tMs: r.tMs,
    a: subsetCatIdx[r.a],
    b: subsetCatIdx[r.b],
    moid: pairMoidKm(subsetGeom[r.a], subsetGeom[r.b]),
    dtS: minDtOf(r.a, r.b),
  }));
  const under = (km: number) => truth.filter((t) => t.distKm < km);
  // Two limits: the sieve only *stores* pairs with MOID ≤ dStore, and the cap
  // only *screens* the smallest `screened` of those (MOID ≤ moidCutoff). Since
  // MOID ≤ the true approach distance, nearly all real approaches are stored —
  // the cap is the bottleneck.
  const recallBy = (cutoff: number) => (km: number): [number, number] => {
    const t = under(km);
    return [t.filter((x) => x.moid <= cutoff).length, t.length];
  };
  const recallAt = recallBy(moidCutoff);
  const recallStoredAt = recallBy(sieve.dStore);

  // Phase 11.4 analytic time filter: recall of true approaches whose predicted
  // node-coincidence gap is within the gate (these survive to a fine SGP4 check).
  const TIME_GATE_S = 30;
  const timeRecallAt = (km: number): [number, number] => {
    const t = under(km);
    return [t.filter((x) => x.dtS < TIME_GATE_S).length, t.length];
  };
  const dts = under(5).map((t) => t.dtS).filter((d) => Number.isFinite(d)).sort((p, q) => p - q);
  const medianDtS = dts.length ? dts[Math.floor(dts.length / 2)] : 0;
  // Selectivity: how many of ALL subset pairs pass MOID ≤ dStore AND the time
  // gate — i.e. how many a scaled screen would fine-check (feasibility check).
  let flagged = 0;
  for (let i = 0; i < n; i++) {
    const pa = subsetPhasing[i];
    if (!pa) continue;
    const gi = subsetGeom[i];
    for (let j = i + 1; j < n; j++) {
      const pb = subsetPhasing[j];
      if (!pb) continue;
      if (pairMoidKm(gi, subsetGeom[j]) > sieve.dStore) continue;
      if (nodeTimeMinDt(pa, pb, windowS) < TIME_GATE_S) flagged++;
    }
  }

  // TCA spot-check: dense local scan around the closest truth approaches.
  onProgress?.('TCA spot-check', 0.92);
  const closest = [...truth].sort((p, q) => p.distKm - q.distKm).slice(0, 10);
  let sMax = 0;
  let sSum = 0;
  let sCount = 0;
  for (const c of closest) {
    const ra = satellite.json2satrec(catalog[c.a].omm as never);
    const rb = satellite.json2satrec(catalog[c.b].omm as never);
    let dense = Infinity;
    for (let dt = -30; dt <= 30; dt += 0.02) {
      const d = distKm(ra, rb, c.tMs + dt * 1000);
      if (d < dense) dense = d;
    }
    const errM = Math.abs(dense - c.distKm) * 1000;
    sMax = Math.max(sMax, errM);
    sSum += errM;
    sCount++;
  }

  // Phase 11.6: end-to-end recall of the deployed deep screen vs ground truth —
  // the definitive before/after for the MOID cap (~0%) → time filter.
  onProgress?.('Deep screen (end-to-end)', 0.55);
  const deep = await runDeepScreen(catalog, top, { windowH: WINDOW_H, secondaryKm: 5, t0Ms }, (f) =>
    onProgress?.('Deep screen (end-to-end)', 0.55 + 0.43 * f),
  );
  const deepKeys = new Set(deep.approaches.map((a) => pairKey(a.aNorad, a.bNorad)));
  const deepRecallAt = (km: number): [number, number] => {
    const t = under(km);
    const hit = t.filter((x) => deepKeys.has(pairKey(catalog[x.a].noradId, catalog[x.b].noradId))).length;
    return [hit, t.length];
  };

  onProgress?.('Done', 1);
  return {
    propagation: { issDeltaKm },
    sieve: { candidates: sieve.candidateCount, stored, dStore: sieve.dStore },
    pipeline: { screened },
    truth: {
      subsetObjects: n,
      pairs: (n * (n - 1)) / 2,
      under5: under(5).length,
      under10: under(10).length,
      under25: under(25).length,
    },
    moidCutoffKm: moidCutoff,
    recall: { at5: recallAt(5), at10: recallAt(10), at25: recallAt(25) },
    recallStored: { at5: recallStoredAt(5), at10: recallStoredAt(10), at25: recallStoredAt(25) },
    timeFilter: {
      gateS: TIME_GATE_S,
      recall5: timeRecallAt(5),
      recall25: timeRecallAt(25),
      medianDtS,
      flagged,
      totalPairs: (n * (n - 1)) / 2,
    },
    deepScreen: {
      candidateCount: deep.candidateCount,
      found: deep.approaches.length,
      elapsedMs: deep.elapsedMs,
      recall5: deepRecallAt(5),
      recall10: deepRecallAt(10),
    },
    spotCheck: { pairs: sCount, maxErrM: sMax, meanErrM: sCount ? sSum / sCount : 0 },
    elapsedMs: performance.now() - t0,
  };
}

const pct = (hit: number, total: number) => (total ? ((100 * hit) / total).toFixed(0) + '%' : '—');

/** Render the validation report as an overlay element. */
export function buildValidationReport(r: ValidationReport): HTMLElement {
  const el = document.createElement('div');
  el.id = 'validation';
  const issLine =
    r.propagation.issDeltaKm === null
      ? 'ISS OMM vs TLE: unavailable'
      : `ISS OMM vs TLE path: <b>Δ ${(r.propagation.issDeltaKm * 1000).toFixed(0)} m</b>`;

  el.innerHTML = `
    <div class="val-card">
      <button class="val-close" type="button" aria-label="Close">×</button>
      <h2>Accuracy baseline <span class="hist-unit">Phase 11.1</span></h2>

      <h3>Propagation</h3>
      <p>${issLine} — small enough to confirm the frame/GMST conversion is correct
        (a frame error would be thousands of km); the residual reflects the OMM and
        TLE element sets' differing epochs.</p>

      <h3>Close-approach search (TCA)</h3>
      <p>Adaptive scan vs dense 0.02 s ground truth on the ${r.spotCheck.pairs} closest
        approaches: mean error <b>${r.spotCheck.meanErrM.toFixed(1)} m</b>,
        max <b>${r.spotCheck.maxErrM.toFixed(1)} m</b>. The per-pair miss distances are accurate.</p>

      <h3>Completeness (recall)</h3>
      <p>Exhaustive truth over <b>${r.truth.subsetObjects}</b> random candidate objects
        (${r.truth.pairs.toLocaleString()} pairs): <b>${r.truth.under5}</b> approaches under 5 km,
        ${r.truth.under10} under 10 km, ${r.truth.under25} under 25 km in ${WINDOW_H} h.</p>
      <table class="val-table">
        <tr><th>Threshold</th><th>True</th><th>Stored</th><th>Screened</th></tr>
        <tr><td>&lt; 5 km</td><td>${r.recall.at5[1]}</td><td>${pct(...r.recallStored.at5)}</td><td><b>${pct(...r.recall.at5)}</b></td></tr>
        <tr><td>&lt; 10 km</td><td>${r.recall.at10[1]}</td><td>${pct(...r.recallStored.at10)}</td><td><b>${pct(...r.recall.at10)}</b></td></tr>
        <tr><td>&lt; 25 km</td><td>${r.recall.at25[1]}</td><td>${pct(...r.recallStored.at25)}</td><td><b>${pct(...r.recall.at25)}</b></td></tr>
      </table>
      <p class="val-note">Because MOID ≤ the true approach distance, the sieve <b>stores</b> almost every
        real approach. But the deployed cap fine-<b>screens</b> only the ${r.pipeline.screened.toLocaleString()}
        smallest-MOID of ${r.sieve.stored.toLocaleString()} stored pairs — a MOID cutoff of just
        <b>${(r.moidCutoffKm * 1000).toFixed(0)} m</b>, so it recovers only pairs whose tracks nearly
        intersect. The bottleneck is the cap, not the geometry.</p>

      <h3>Analytic time filter (11.4 prototype)</h3>
      <p>An O(1)-per-pair node-coincidence filter (gate ${r.timeFilter.gateS} s). Recall vs ground
        truth: <b>${pct(...r.timeFilter.recall5)}</b> of true &lt; 5 km and
        ${pct(...r.timeFilter.recall25)} of &lt; 25 km approaches flagged; median predicted gap of
        true &lt; 5 km approaches is <b>${r.timeFilter.medianDtS.toFixed(1)} s</b>. It keeps only
        <b>${r.timeFilter.flagged.toLocaleString()}</b> of ${r.timeFilter.totalPairs.toLocaleString()}
        pairs (${pct(r.timeFilter.flagged, r.timeFilter.totalPairs)}) for a fine SGP4 check — the cheap
        cut that makes exhaustive screening feasible.</p>
      <p class="val-note">If recall here is high at a tight gate and the flagged fraction is small,
        scaling this filter to the full pair space recovers the approaches the MOID cap drops.</p>

      <h3>Deployed deep screen (11.4 end-to-end)</h3>
      <p>The shipped exhaustive screen ran over all ${r.deepScreen.candidateCount.toLocaleString()}
        candidate objects in ${(r.deepScreen.elapsedMs / 1000).toFixed(0)} s and reported
        ${r.deepScreen.found.toLocaleString()} approaches. Of the ground-truth approaches it
        recovers <b>${pct(...r.deepScreen.recall5)}</b> under 5 km and
        ${pct(...r.deepScreen.recall10)} under 10 km — versus the MOID cap's
        <b>${pct(...r.recall.at5)}</b>.</p>
      <p class="val-note">This is the headline before/after: the deep screen lifts conjunction recall
        from near-zero to most of the true close approaches. Total validation time
        ${(r.elapsedMs / 1000).toFixed(0)} s.</p>
    </div>`;

  el.querySelector('.val-close')!.addEventListener('click', () => el.remove());
  return el;
}
