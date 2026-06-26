import * as satellite from 'satellite.js';
import type { OmmRecord } from './catalog';

// Phase 10.4 — fine close-approach (TCA) search worker. Holds satrecs for the
// candidate objects and screens an assigned chunk of pairs over the time window.
//
// Per pair we run an adaptive "conjunction-box" scan of the relative distance
// d(t): the step is (d − threshold) / V_MAX, where V_MAX bounds the relative
// speed. Because d can change by at most V_MAX·Δt over a step, this provably
// never skips a sub-threshold approach, yet it jumps over the long stretches
// where the two objects are far apart — i.e. it *is* the time filter. The
// bracketed minimum is then refined by golden-section search to a sub-second
// time of closest approach. Distances are computed in the inertial frame
// (frame-invariant for two objects at one instant), so no GMST is needed until
// we localise the hotspot.

const RE = 6378.137; // km
const V_MAX = 16; // km/s — safe bound on relative speed (≈ 2× LEO orbital speed)
const MIN_STEP = 2; // s — floor on the adaptive step (sampling near approaches)
const MAX_ITERS = 3500; // guard against slow co-orbiting pairs

export interface ConjInit {
  type: 'init';
  records: OmmRecord[];
}
export interface ConjScreen {
  type: 'screen';
  pairs: Int32Array; // flat [localA, localB] candidate-local index pairs
  t0Ms: number;
  windowS: number;
  primaryKm: number;
  secondaryKm: number;
  /** Record a pair's closest approach only if it gets within this (km). */
  displayGateKm: number;
}
export type ConjRequest = ConjInit | ConjScreen;

export interface ConjInitDone {
  type: 'init-done';
}
export interface ConjRecord {
  a: number; // candidate-local index
  b: number;
  distKm: number;
  tMs: number;
  altKm: number;
  ex: number; // ECEF metres at the conjunction (for the globe hotspot)
  ey: number;
  ez: number;
}
export interface ConjResult {
  type: 'result';
  processed: number;
  records: ConjRecord[];
}
export type ConjResponse = ConjInitDone | ConjResult;

const ctx = self as unknown as Worker;
let satrecs: satellite.SatRec[] = [];
const scratch = new Date(0);

interface Vec {
  x: number;
  y: number;
  z: number;
}

/** ECI (TEME) position (km) at the given epoch, or null on propagation failure. */
function eci(rec: satellite.SatRec, ms: number): Vec | null {
  scratch.setTime(ms);
  const pv = satellite.propagate(rec, scratch);
  const p = pv && pv.position;
  if (p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)) {
    return p as Vec;
  }
  return null;
}

/** Relative distance (km) of two objects at the given epoch (∞ if either fails). */
function dist(a: satellite.SatRec, b: satellite.SatRec, ms: number): number {
  const pa = eci(a, ms);
  const pb = eci(b, ms);
  if (!pa || !pb) return Infinity;
  const dx = pa.x - pb.x;
  const dy = pa.y - pb.y;
  const dz = pa.z - pb.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

ctx.addEventListener('message', (e: MessageEvent<ConjRequest>) => {
  const msg = e.data;

  if (msg.type === 'init') {
    type OmmArg = Parameters<typeof satellite.json2satrec>[0];
    satrecs = msg.records.map((r) => satellite.json2satrec(r as unknown as OmmArg));
    const done: ConjInitDone = { type: 'init-done' };
    ctx.postMessage(done);
    return;
  }

  const { pairs, t0Ms, windowS, secondaryKm, displayGateKm } = msg;
  const records: ConjRecord[] = [];

  for (let k = 0; k < pairs.length; k += 2) {
    const a = satrecs[pairs[k]];
    const b = satrecs[pairs[k + 1]];

    // Adaptive conjunction-box scan for the global minimum over the window. The
    // step (d − secondary)/V_MAX provably never skips a sub-secondary approach;
    // far apart it takes big jumps, near a crossing it samples at MIN_STEP.
    let t = 0;
    let best = Infinity;
    let bestT = 0;
    let iters = 0;
    while (t <= windowS && iters < MAX_ITERS) {
      const d = dist(a, b, t0Ms + t * 1000);
      if (d < best) {
        best = d;
        bestT = t;
      }
      let step = (d - secondaryKm) / V_MAX;
      if (step < MIN_STEP) step = MIN_STEP;
      t += step;
      iters++;
    }
    // Only the closest approaches are worth reporting.
    if (best > displayGateKm) continue;

    // Golden-section refine of the bracketed minimum (sub-second TCA). The
    // bracket spans the local sample spacing, ≈ (best − secondary)/V_MAX.
    const halfWin = Math.min(30, Math.max(MIN_STEP, (best - secondaryKm) / V_MAX));
    let lo = Math.max(0, bestT - halfWin);
    let hi = Math.min(windowS, bestT + halfWin);
    const gr = 0.6180339887498949;
    let c = hi - gr * (hi - lo);
    let dd = lo + gr * (hi - lo);
    let fc = dist(a, b, t0Ms + c * 1000);
    let fd = dist(a, b, t0Ms + dd * 1000);
    for (let it = 0; it < 40 && hi - lo > 5e-4; it++) {
      if (fc < fd) {
        hi = dd; dd = c; fd = fc;
        c = hi - gr * (hi - lo);
        fc = dist(a, b, t0Ms + c * 1000);
      } else {
        lo = c; c = dd; fc = fd;
        dd = lo + gr * (hi - lo);
        fd = dist(a, b, t0Ms + dd * 1000);
      }
    }
    const tMin = fc < fd ? c : dd;
    const dMin = Math.min(fc, fd, best);

    // Localise the closest approach for the globe hotspot + altitude.
    const ms = t0Ms + tMin * 1000;
    const pa = eci(a, ms);
    const pb = eci(b, ms);
    if (!pa || !pb) continue;
    const mx = (pa.x + pb.x) / 2;
    const my = (pa.y + pb.y) / 2;
    const mz = (pa.z + pb.z) / 2;
    const altKm = Math.sqrt(mx * mx + my * my + mz * mz) - RE;
    scratch.setTime(ms);
    const gmst = satellite.gstime(scratch);
    const ecf = satellite.eciToEcf({ x: mx, y: my, z: mz } as Vec, gmst);

    records.push({
      a: pairs[k],
      b: pairs[k + 1],
      distKm: dMin,
      tMs: ms,
      altKm,
      ex: ecf.x * 1000,
      ey: ecf.y * 1000,
      ez: ecf.z * 1000,
    });
  }

  const res: ConjResult = { type: 'result', processed: pairs.length / 2, records };
  ctx.postMessage(res);
});
