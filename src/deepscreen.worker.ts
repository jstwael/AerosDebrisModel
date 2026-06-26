import * as satellite from 'satellite.js';
import type { OmmRecord } from './catalog';
import { objectGeom, pairMoidKm, type ObjGeom } from './orbit-geometry';
import { objectPhasing, nodeTimeBest, type Phasing } from './timefilter';
import { collisionProbability, ricSigmaForAge } from './pc';

// Phase 11.4 (scaled) — exhaustive conjunction screening. Each worker holds the
// full candidate set (geometry + phasing + satrecs) and screens an assigned
// slice of the pair space through three O(1) filters in order:
//   1. perigee/apogee radial-band overlap,
//   2. orbit-path MOID ≤ dStore,
//   3. analytic node-coincidence time gap ≤ gate (the 11.4 time filter).
// Only the survivors (~0.7% of pairs, per the 11.1 validation) get a bounded
// fine SGP4 search around the predicted coincidence time. This recovers the
// real approaches the deployed MOID cap drops (~0% → ~76% recall at <5 km).

const RE = 6378.137; // km
const V_MAX = 16; // km/s, safe relative-speed bound for the conjunction-box step
const MIN_STEP = 1; // s, floor on the fine-search step

export interface DeepInit {
  type: 'init';
  records: OmmRecord[];
  /** Nominal hard-body radius (km) per candidate, parallel to `records`. */
  radii: Float64Array;
  t0Ms: number;
}
export interface DeepScreen {
  type: 'screen';
  iStart: number;
  iEnd: number;
  dStoreKm: number;
  gateS: number; // node-coincidence time gate
  windowS: number;
  searchHalfS: number; // fine-search half-window around the predicted time
  secondaryKm: number;
  displayGateKm: number; // record a pair only if it gets this close
  t0Ms: number;
}
export type DeepRequest = DeepInit | DeepScreen;

export interface DeepInitDone {
  type: 'init-done';
}
export interface DeepRecord {
  a: number;
  b: number;
  distKm: number;
  tMs: number;
  altKm: number;
  ex: number;
  ey: number;
  ez: number;
  pc: number;
}
export interface DeepResult {
  type: 'result';
  flagged: number; // pairs that passed all three filters (fine-searched)
  records: DeepRecord[];
}
export type DeepResponse = DeepInitDone | DeepResult;

const ctx = self as unknown as Worker;
let satrecs: satellite.SatRec[] = [];
let geom: ObjGeom[] = [];
let phasing: (Phasing | null)[] = [];
let radii: Float64Array = new Float64Array(0);
let ageDays: Float64Array = new Float64Array(0); // element-set age at t0
const scratch = new Date(0);

interface Vec { x: number; y: number; z: number }

function eci(rec: satellite.SatRec, ms: number): Vec | null {
  scratch.setTime(ms);
  const pv = satellite.propagate(rec, scratch);
  const p = pv && pv.position;
  if (p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)) return p as Vec;
  return null;
}

function dist(a: satellite.SatRec, b: satellite.SatRec, ms: number): number {
  const pa = eci(a, ms);
  const pb = eci(b, ms);
  if (!pa || !pb) return Infinity;
  const dx = pa.x - pb.x, dy = pa.y - pb.y, dz = pa.z - pb.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

ctx.addEventListener('message', (e: MessageEvent<DeepRequest>) => {
  const msg = e.data;

  if (msg.type === 'init') {
    type OmmArg = Parameters<typeof satellite.json2satrec>[0];
    satrecs = msg.records.map((r) => satellite.json2satrec(r as unknown as OmmArg));
    geom = msg.records.map((r) => objectGeom(r));
    phasing = satrecs.map((s) => objectPhasing(s, msg.t0Ms));
    radii = msg.radii;
    ageDays = new Float64Array(
      msg.records.map((r) => {
        const epochMs = Date.parse(String(r.EPOCH));
        return Number.isFinite(epochMs) ? (msg.t0Ms - epochMs) / 86400000 : 0;
      }),
    );
    ctx.postMessage({ type: 'init-done' } as DeepInitDone);
    return;
  }

  const { iStart, iEnd, dStoreKm, gateS, windowS, searchHalfS, secondaryKm, displayGateKm, t0Ms } = msg;
  const M = geom.length;
  const records: DeepRecord[] = [];
  let flagged = 0;

  for (let i = iStart; i < iEnd; i++) {
    const gi = geom[i];
    const pi = phasing[i];
    if (!pi) continue;
    const rai = gi.ra, rpi = gi.rp;

    for (let j = i + 1; j < M; j++) {
      const gj = geom[j];
      // 1. radial-band overlap
      if (Math.max(rpi, gj.rp) - Math.min(rai, gj.ra) > dStoreKm) continue;
      // 2. orbit-path MOID
      if (pairMoidKm(gi, gj) > dStoreKm) continue;
      // 3. analytic node-coincidence time gap
      const pj = phasing[j];
      if (!pj) continue;
      const nc = nodeTimeBest(pi, pj, windowS);
      if (nc.dt > gateS) continue;
      flagged++;

      // Fine SGP4 search around the predicted coincidence time.
      const a = satrecs[i];
      const b = satrecs[j];
      let t = Math.max(0, nc.tMid - searchHalfS);
      const tEnd = Math.min(windowS, nc.tMid + searchHalfS);
      let best = Infinity;
      let bestT = t;
      while (t <= tEnd) {
        const d = dist(a, b, t0Ms + t * 1000);
        if (d < best) { best = d; bestT = t; }
        let step = (d - secondaryKm) / V_MAX;
        if (step < MIN_STEP) step = MIN_STEP;
        t += step;
      }
      if (best > displayGateKm) continue;

      // Golden-section refine of the bracketed minimum.
      const half = Math.min(8, Math.max(MIN_STEP, (best - secondaryKm) / V_MAX));
      let lo = Math.max(0, bestT - half);
      let hi = Math.min(windowS, bestT + half);
      const gr = 0.6180339887498949;
      let c = hi - gr * (hi - lo);
      let dd = lo + gr * (hi - lo);
      let fc = dist(a, b, t0Ms + c * 1000);
      let fd = dist(a, b, t0Ms + dd * 1000);
      for (let it = 0; it < 40 && hi - lo > 5e-4; it++) {
        if (fc < fd) { hi = dd; dd = c; fd = fc; c = hi - gr * (hi - lo); fc = dist(a, b, t0Ms + c * 1000); }
        else { lo = c; c = dd; fc = fd; dd = lo + gr * (hi - lo); fd = dist(a, b, t0Ms + dd * 1000); }
      }
      const tMin = fc < fd ? c : dd;
      const dMin = Math.min(fc, fd, best);
      if (dMin > displayGateKm) continue;

      const ms = t0Ms + tMin * 1000;
      scratch.setTime(ms);
      const pvA = satellite.propagate(a, scratch);
      const pvB = satellite.propagate(b, scratch);
      const pa = pvA && pvA.position;
      const pb = pvB && pvB.position;
      const va = pvA && pvA.velocity;
      const vb = pvB && pvB.velocity;
      if (!pa || !pb || !va || !vb) continue;
      const mx = (pa.x + pb.x) / 2, my = (pa.y + pb.y) / 2, mz = (pa.z + pb.z) / 2;
      const altKm = Math.sqrt(mx * mx + my * my + mz * mz) - RE;
      const ecf = satellite.eciToEcf({ x: mx, y: my, z: mz } as Vec, satellite.gstime(scratch));
      const pc = collisionProbability(
        pa as Vec, va as Vec, ricSigmaForAge(ageDays[i]),
        pb as Vec, vb as Vec, ricSigmaForAge(ageDays[j]),
        radii[i] + radii[j],
      );
      records.push({ a: i, b: j, distKm: dMin, tMs: ms, altKm, ex: ecf.x * 1000, ey: ecf.y * 1000, ez: ecf.z * 1000, pc });
    }
  }

  ctx.postMessage({ type: 'result', flagged, records } as DeepResult);
});
