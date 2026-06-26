// Phase 10.3 — candidate sieve worker. Runs two cheap, time-independent
// geometric pre-filters over a slice of the candidate pairs (i in [iStart,iEnd),
// j in (i, M)). No propagation: everything below is Keplerian geometry derived
// once on the main thread and broadcast here.
//
//   Stage 1 — perigee/apogee (radial-band overlap): two orbits can only meet if
//             their geocentric radius ranges [rp, ra] come within D km.
//   Stage 2 — orbit-path / MOID: the two orbit tracks are closest along their
//             mutual line of nodes û = n̂_i × n̂_j. Each orbit crosses ±û at a
//             radius r = p / (1 + e·(û·p̂)); the minimum of the same-side gaps
//             approximates the minimum orbit-to-orbit distance (MOID).

export interface SieveInit {
  type: 'init';
  M: number;
  // Per-candidate geometry (length M each).
  nx: Float64Array; ny: Float64Array; nz: Float64Array; // orbit-normal unit vec
  px: Float64Array; py: Float64Array; pz: Float64Array; // perigee unit vector
  slr: Float64Array; // semi-latus rectum p = a(1-e²), km
  ecc: Float64Array;
  rp: Float64Array; // perigee radius, km
  ra: Float64Array; // apogee radius, km
}
export interface SieveScreen {
  type: 'screen';
  iStart: number;
  iEnd: number;
  D: number; // funnel distance threshold, km (counts everything ≤ D)
  dStore: number; // only pairs with MOID ≤ dStore are kept for Phase 10.4
  maxPairs: number; // cap on stored survivor pairs in this chunk
}
export type SieveRequest = SieveInit | SieveScreen;

export interface SieveInitDone {
  type: 'init-done';
}
export interface SieveResult {
  type: 'result';
  raw: number;
  afterRadial: number;
  afterPath: number;
  /** Flat [i, j] candidate-LOCAL-index pairs with MOID ≤ dStore (capped). */
  pairs: Int32Array;
  /** MOID (km) for each stored pair, parallel to `pairs`. */
  moids: Float32Array;
  capped: boolean;
}
export type SieveResponse = SieveInitDone | SieveResult;

const ctx = self as unknown as Worker;
let C: SieveInit | null = null;

ctx.addEventListener('message', (e: MessageEvent<SieveRequest>) => {
  const msg = e.data;

  if (msg.type === 'init') {
    C = msg;
    const done: SieveInitDone = { type: 'init-done' };
    ctx.postMessage(done);
    return;
  }

  const c = C!;
  const { M, nx, ny, nz, px, py, pz, slr, ecc, rp, ra } = c;
  const { iStart, iEnd, D, dStore, maxPairs } = msg;

  let raw = 0;
  let afterRadial = 0;
  let afterPath = 0;
  let capped = false;
  const out: number[] = [];
  const moidOut: number[] = [];

  for (let i = iStart; i < iEnd; i++) {
    const rai = ra[i];
    const rpi = rp[i];
    const nix = nx[i], niy = ny[i], niz = nz[i];
    const pix = px[i], piy = py[i], piz = pz[i];
    const slri = slr[i], ei = ecc[i];

    for (let j = i + 1; j < M; j++) {
      raw++;

      // Stage 1 — radial-band overlap. Gap > D ⇒ can never meet.
      const gap = Math.max(rpi, rp[j]) - Math.min(rai, ra[j]);
      if (gap > D) continue;
      afterRadial++;

      // Stage 2 — orbit-path / MOID along the mutual node line û = n̂_i × n̂_j.
      const njx = nx[j], njy = ny[j], njz = nz[j];
      let ux = niy * njz - niz * njy;
      let uy = niz * njx - nix * njz;
      let uz = nix * njy - niy * njx;
      const un = Math.sqrt(ux * ux + uy * uy + uz * uz);

      let moid: number;
      if (un < 1e-6) {
        // Near-coplanar: no node line. Two coplanar (concentric) orbits are
        // closest across their radial gap, so MOID ≈ the band gap — NOT zero.
        // (Zeroing it here would flood the closest-pair list with co-altitude,
        // co-orbiting constellation members that never actually conjunct.)
        moid = gap > 0 ? gap : 0;
      } else {
        ux /= un; uy /= un; uz /= un;
        const cosI = ux * pix + uy * piy + uz * piz; // û·p̂_i = cos ν_i at +û
        const riPlus = slri / (1 + ei * cosI);
        const riMinus = slri / (1 - ei * cosI);
        const cosJ = ux * px[j] + uy * py[j] + uz * pz[j];
        const rjPlus = slr[j] / (1 + ecc[j] * cosJ);
        const rjMinus = slr[j] / (1 - ecc[j] * cosJ);
        const dPlus = Math.abs(riPlus - rjPlus); // both crossings on +û
        const dMinus = Math.abs(riMinus - rjMinus); // both on −û
        moid = dPlus < dMinus ? dPlus : dMinus;
      }
      if (moid > D) continue;
      afterPath++;

      // Only the geometrically closest pairs are worth fine-screening in 10.4.
      if (moid <= dStore) {
        if (out.length < maxPairs * 2) {
          out.push(i, j);
          moidOut.push(moid);
        } else {
          capped = true;
        }
      }
    }
  }

  const pairs = Int32Array.from(out);
  const moids = Float32Array.from(moidOut);
  const res: SieveResult = { type: 'result', raw, afterRadial, afterPath, pairs, moids, capped };
  ctx.postMessage(res, [pairs.buffer, moids.buffer]);
});
