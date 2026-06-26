import * as satellite from 'satellite.js';

// Phase 11.4 (core) — analytic conjunction time filter. Two objects can only
// collide near their mutual line of nodes û = n̂_A × n̂_B (where the MOID lives);
// a real approach additionally needs BOTH objects to be at that node at the same
// time. This O(1)-per-pair filter predicts the node-crossing times of each object
// (from its phase + mean motion at t0) and returns the smallest time gap between
// A and B being at the same node within the window. Pairs whose gap exceeds a
// few seconds can never approach closely and are rejected without propagation —
// the cheap cut that lets the full pair space be screened (the 11.1 baseline
// showed MOID-ranking alone gives ~0% recall).
//
// Approximation: orbit planes are taken as fixed over the window (J2 nodal
// precession ignored). For co-altitude / similar-inclination pairs (the bulk of
// the dense shells) both planes precess together, so the relative timing is
// stable; dissimilar-inclination pairs drift more and need a looser gate.

const MU = 398600.4418; // km³/s²
const TWO_PI = 2 * Math.PI;

export interface Phasing {
  nx: number; ny: number; nz: number; // orbit-normal unit vector (ECI)
  e1x: number; e1y: number; e1z: number; // ascending-node unit direction
  e2x: number; e2y: number; e2z: number; // in-plane, 90° ahead of e1
  u0: number; // argument of latitude at t0 (rad)
  nMean: number; // mean motion / mean rate of argument of latitude (rad/s)
}

/** Orbit phasing at t0 from an SGP4 state — accurate (includes the epoch→t0 drift). */
export function objectPhasing(satrec: satellite.SatRec, t0Ms: number): Phasing | null {
  const pv = satellite.propagate(satrec, new Date(t0Ms));
  const r = pv && pv.position;
  const v = pv && pv.velocity;
  if (!r || !v) return null;

  // Orbit normal n̂ = r × v.
  let nx = r.y * v.z - r.z * v.y;
  let ny = r.z * v.x - r.x * v.z;
  let nz = r.x * v.y - r.y * v.x;
  const nn = Math.sqrt(nx * nx + ny * ny + nz * nz);
  if (nn === 0) return null;
  nx /= nn; ny /= nn; nz /= nn;

  // Ascending-node direction ê1 = ẑ × n̂ (the line of nodes), normalized.
  const h = Math.hypot(nx, ny);
  if (h < 1e-9) return null; // equatorial — no defined node line
  const e1x = -ny / h;
  const e1y = nx / h;
  const e1z = 0;
  // ê2 = n̂ × ê1 (completes the in-plane right-handed frame, ahead in motion).
  const e2x = ny * e1z - nz * e1y;
  const e2y = nz * e1x - nx * e1z;
  const e2z = nx * e1y - ny * e1x;

  // Argument of latitude at t0.
  const u0 = Math.atan2(r.x * e2x + r.y * e2y + r.z * e2z, r.x * e1x + r.y * e1y + r.z * e1z);

  // Mean motion from vis-viva (so the rate is the secular one, not instantaneous).
  const rmag = Math.hypot(r.x, r.y, r.z);
  const vmag = Math.hypot(v.x, v.y, v.z);
  const a = 1 / (2 / rmag - (vmag * vmag) / MU);
  const nMean = Math.sqrt(MU / (a * a * a));

  return { nx, ny, nz, e1x, e1y, e1z, e2x, e2y, e2z, u0, nMean };
}

/** Argument of latitude where the orbit's track crosses direction (ux,uy,uz). */
function argOfLat(p: Phasing, ux: number, uy: number, uz: number): number {
  return Math.atan2(
    ux * p.e2x + uy * p.e2y + uz * p.e2z,
    ux * p.e1x + uy * p.e1y + uz * p.e1z,
  );
}

export interface NodeCoincidence {
  /** Smallest |t_A − t_B| (s) of A and B at the same mutual node in [0, window]. */
  dt: number;
  /** Midpoint time (s into the window) of that closest coincidence — seeds the
   *  fine SGP4 search. */
  tMid: number;
}

/** Best node coincidence of A and B within [0, window] (gap + seed time). */
export function nodeTimeBest(a: Phasing, b: Phasing, windowS: number): NodeCoincidence {
  // Mutual node line û = n̂_A × n̂_B.
  let ux = a.ny * b.nz - a.nz * b.ny;
  let uy = a.nz * b.nx - a.nx * b.nz;
  let uz = a.nx * b.ny - a.ny * b.nx;
  const un = Math.sqrt(ux * ux + uy * uy + uz * uz);
  if (un < 1e-6) return { dt: 0, tMid: 0 }; // coplanar: no node line
  ux /= un; uy /= un; uz /= un;

  const uA = argOfLat(a, ux, uy, uz);
  const uB = argOfLat(b, ux, uy, uz);
  const TA = TWO_PI / a.nMean;
  const TB = TWO_PI / b.nMean;

  let best = Infinity;
  let bestMid = 0;
  // The conjunction is at +û (both at +û) or −û (both at −û).
  for (const side of [0, Math.PI]) {
    const tA = crossingTimes(uA + side, a.u0, a.nMean, TA, windowS);
    const tB = crossingTimes(uB + side, b.u0, b.nMean, TB, windowS);
    for (const x of tA) {
      for (const y of tB) {
        const d = Math.abs(x - y);
        if (d < best) {
          best = d;
          bestMid = (x + y) / 2;
        }
      }
    }
  }
  return { dt: best, tMid: bestMid };
}

/** Convenience: just the smallest node-coincidence gap (s). */
export function nodeTimeMinDt(a: Phasing, b: Phasing, windowS: number): number {
  return nodeTimeBest(a, b, windowS).dt;
}

/** Times in [0, window] when argument of latitude reaches uNode (mod 2π). */
function crossingTimes(uNode: number, u0: number, nMean: number, T: number, windowS: number): number[] {
  let d = uNode - u0;
  d -= TWO_PI * Math.floor(d / TWO_PI); // wrap to [0, 2π)
  const out: number[] = [];
  for (let t = d / nMean; t < windowS; t += T) out.push(t);
  return out;
}
