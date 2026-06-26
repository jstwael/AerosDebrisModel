import { altitudeKm, type CatalogObject } from './catalog';
import { barRows, section, type Bar } from './charts';
import { PropagatorPool } from './propagator-pool';
import type { SieveInit, SieveResponse } from './sieve.worker';

// Phase 10.3 — candidate sieve. Scopes pairwise close-approach screening to the
// top risk shells (from 10.2), then funnels the pair space through two cheap,
// time-independent geometric filters running in Web Workers. Pure orbital
// geometry — no propagation needed.

const RE = 6378.137; // km (matches catalog.ts)
const MU = 398600.4418; // km³/s²
const DEG2RAD = Math.PI / 180;

/** Funnel distance threshold (km): generous superset of 10.4's 1–5 km screen. */
const DEFAULT_D_KM = 10;
/** Only pairs whose orbit tracks pass within this (km) are kept for 10.4. */
const DEFAULT_D_STORE_KM = 6;
/** Cap on survivor pairs kept per worker chunk (bounds message size). */
const PER_CHUNK_CAP = 20000;
/** Cap on the survivor list stored for Phase 10.4 (funnel counts stay exact). */
const GLOBAL_PAIR_CAP = 100000;

export interface ShellRange {
  index: number;
  altInner: number;
  altOuter: number;
}

/** Per-candidate Keplerian geometry, ready to broadcast to the sieve workers. */
interface Candidates {
  /** Catalog index for candidate m. */
  indexMap: number[];
  M: number;
  geom: Omit<SieveInit, 'type'>;
}

/** Semi-major axis (km) from mean motion (rev/day) — fallback when no apo/peri. */
function semiMajorFromMeanMotion(revPerDay: number): number {
  const n = (revPerDay * 2 * Math.PI) / 86400; // rad/s
  return Math.cbrt(MU / (n * n));
}

/** Gather objects whose mean altitude lies in one of the given shells and
 * precompute their orbit geometry (normal vector, perigee vector, etc.). */
function prepareCandidates(catalog: CatalogObject[], ranges: ShellRange[]): Candidates {
  const indexMap: number[] = [];
  for (let k = 0; k < catalog.length; k++) {
    const a = altitudeKm(catalog[k].omm);
    if (!Number.isFinite(a) || a < 0) continue;
    for (const r of ranges) {
      if (a >= r.altInner && a < r.altOuter) {
        indexMap.push(k);
        break;
      }
    }
  }

  const M = indexMap.length;
  const nx = new Float64Array(M), ny = new Float64Array(M), nz = new Float64Array(M);
  const px = new Float64Array(M), py = new Float64Array(M), pz = new Float64Array(M);
  const slr = new Float64Array(M), ecc = new Float64Array(M);
  const rp = new Float64Array(M), ra = new Float64Array(M);

  for (let m = 0; m < M; m++) {
    const omm = catalog[indexMap[m]].omm;

    // Radius range from apo/peri altitude, else from mean motion + eccentricity.
    const apoAlt = Number(omm.APOAPSIS);
    const periAlt = Number(omm.PERIAPSIS);
    let raKm: number;
    let rpKm: number;
    if (Number.isFinite(apoAlt) && Number.isFinite(periAlt)) {
      raKm = RE + apoAlt;
      rpKm = RE + periAlt;
    } else {
      const aa = semiMajorFromMeanMotion(Number(omm.MEAN_MOTION));
      const ee = Number(omm.ECCENTRICITY) || 0;
      raKm = aa * (1 + ee);
      rpKm = aa * (1 - ee);
    }
    const aSemi = (raKm + rpKm) / 2;
    const e = (raKm - rpKm) / (raKm + rpKm);

    const inc = Number(omm.INCLINATION) * DEG2RAD;
    const raan = Number(omm.RA_OF_ASC_NODE) * DEG2RAD;
    const argp = Number(omm.ARG_OF_PERICENTER) * DEG2RAD;
    const si = Math.sin(inc), ci = Math.cos(inc);
    const sO = Math.sin(raan), cO = Math.cos(raan);
    const sw = Math.sin(argp), cw = Math.cos(argp);

    // Orbit-normal (angular-momentum) unit vector in ECI.
    nx[m] = si * sO;
    ny[m] = -si * cO;
    nz[m] = ci;
    // Perigee (eccentricity-vector) unit direction in ECI.
    px[m] = cO * cw - sO * sw * ci;
    py[m] = sO * cw + cO * sw * ci;
    pz[m] = sw * si;

    slr[m] = aSemi * (1 - e * e);
    ecc[m] = e;
    rp[m] = rpKm;
    ra[m] = raKm;
  }

  return { indexMap, M, geom: { M, nx, ny, nz, px, py, pz, slr, ecc, rp, ra } };
}

export interface SieveResultData {
  candidateCount: number;
  shells: ShellRange[];
  rawPairs: number;
  afterRadial: number;
  afterPath: number;
  /** Flat [localA, localB] closest-MOID survivor pairs (MOID-sorted, capped). */
  pairs: Int32Array;
  /** MOID (km) per stored pair, parallel to `pairs`. */
  moids: Float32Array;
  /** Maps a candidate-local index to its catalog index. */
  indexMap: number[];
  capped: boolean;
  elapsedMs: number;
  D: number;
  dStore: number;
}

/**
 * Screen the candidate pairs in the given shells through both filters, sharded
 * across workers with a chunk queue. `onProgress` reports completion fraction.
 */
export async function runSieve(
  catalog: CatalogObject[],
  shells: ShellRange[],
  opts: { D?: number; dStore?: number } = {},
  onProgress?: (fraction: number) => void,
): Promise<SieveResultData> {
  const D = opts.D ?? DEFAULT_D_KM;
  const dStore = opts.dStore ?? DEFAULT_D_STORE_KM;
  const cand = prepareCandidates(catalog, shells);
  const M = cand.M;
  const t0 = performance.now();

  const workerCount = Math.min(PropagatorPool.defaultWorkerCount(), Math.max(1, M));
  const workers: Worker[] = [];
  for (let w = 0; w < workerCount; w++) {
    workers.push(new Worker(new URL('./sieve.worker.ts', import.meta.url), { type: 'module' }));
  }

  // Broadcast candidate geometry to every worker (clone, not transfer, so each
  // gets its own copy and the typed arrays survive for the next worker).
  await Promise.all(
    workers.map(
      (w) =>
        new Promise<void>((resolve) => {
          const onInit = (e: MessageEvent<SieveResponse>) => {
            if (e.data.type === 'init-done') {
              w.removeEventListener('message', onInit);
              resolve();
            }
          };
          w.addEventListener('message', onInit);
          w.postMessage({ type: 'init', ...cand.geom });
        }),
    ),
  );

  // Split the outer index range into chunks; idle workers pull the next chunk,
  // which load-balances the triangular pair workload.
  const CHUNKS = Math.max(workerCount * 4, 32);
  const chunkSize = Math.max(1, Math.ceil(M / CHUNKS));
  const ranges: [number, number][] = [];
  for (let s = 0; s < M; s += chunkSize) ranges.push([s, Math.min(s + chunkSize, M)]);

  let next = 0;
  let active = 0;
  let done = 0;
  let rawPairs = 0;
  let afterRadial = 0;
  let afterPath = 0;
  let capped = false;
  // Collect survivor pairs (candidate-local indices) with their MOID; trimmed
  // to the closest GLOBAL_PAIR_CAP by MOID at the end.
  const collected: { a: number; b: number; moid: number }[] = [];

  await new Promise<void>((resolve) => {
    const assign = (w: Worker): void => {
      if (next < ranges.length) {
        const [iStart, iEnd] = ranges[next++];
        active++;
        w.postMessage({ type: 'screen', iStart, iEnd, D, dStore, maxPairs: PER_CHUNK_CAP });
      } else if (active === 0) {
        resolve();
      }
    };

    for (const w of workers) {
      w.onmessage = (e: MessageEvent<SieveResponse>) => {
        const m = e.data;
        if (m.type !== 'result') return;
        rawPairs += m.raw;
        afterRadial += m.afterRadial;
        afterPath += m.afterPath;
        if (m.capped) capped = true;
        for (let k = 0; k < m.pairs.length; k += 2) {
          collected.push({ a: m.pairs[k], b: m.pairs[k + 1], moid: m.moids[k / 2] });
        }
        active--;
        done++;
        onProgress?.(done / ranges.length);
        assign(w);
      };
    }

    if (ranges.length === 0) resolve();
    else for (const w of workers) assign(w);
  });

  workers.forEach((w) => w.terminate());

  // Keep the closest-MOID pairs (most likely to actually conjunct in 10.4).
  collected.sort((p, q) => p.moid - q.moid);
  if (collected.length > GLOBAL_PAIR_CAP) {
    collected.length = GLOBAL_PAIR_CAP;
    capped = true;
  }
  const pairs = new Int32Array(collected.length * 2);
  const moids = new Float32Array(collected.length);
  for (let k = 0; k < collected.length; k++) {
    pairs[k * 2] = collected[k].a;
    pairs[k * 2 + 1] = collected[k].b;
    moids[k] = collected[k].moid;
  }

  return {
    candidateCount: M,
    shells,
    rawPairs,
    afterRadial,
    afterPath,
    pairs,
    moids,
    indexMap: cand.indexMap,
    capped,
    elapsedMs: performance.now() - t0,
    D,
    dStore,
  };
}

/** Render the sieve funnel (raw → after radial → after orbit-path) as DOM. */
export function buildFunnel(r: SieveResultData): string {
  const bars: Bar[] = [
    { label: 'Raw pairs', value: r.rawPairs },
    { label: 'After perigee/apogee', value: r.afterRadial },
    { label: 'After orbit-path (MOID)', value: r.afterPath, highlight: true },
  ];
  const pct = (n: number) => (r.rawPairs ? ((100 * n) / r.rawPairs).toFixed(1) : '0');
  const footer =
    `Screened <b>${r.candidateCount.toLocaleString()}</b> objects in the top ` +
    `${r.shells.length} shells in ${(r.elapsedMs / 1000).toFixed(1)} s. The ` +
    `perigee/apogee filter drops pairs at non-overlapping altitudes ` +
    `(→ ${pct(r.afterRadial)}%); the orbit-path (MOID) filter adds little here ` +
    `because these near-circular, co-altitude orbits genuinely cross. ` +
    `<b>${r.afterPath.toLocaleString()}</b> geometric candidates remain — the ` +
    `decisive cut is the time filter in Phase 10.4.`;

  const note =
    `<p class="risk-note">Within these tightly packed shells the geometric
     filters prune modestly: most surviving pairs really do have crossing
     tracks, so two objects collide only if they reach the crossing point at the
     same moment — the decisive cut is the time filter in Phase 10.4. Kept the
     <b>${(r.pairs.length / 2).toLocaleString()}</b> closest-MOID pairs (orbit
     tracks within ${r.dStore} km) to fine-screen next; the funnel counts above
     are exact.</p>`;

  return (
    section(
      `Candidate sieve funnel <span class="hist-unit">≤ ${r.D} km</span>`,
      `<div class="hist-rows">${barRows(bars)}</div>`,
      footer,
    ) + note
  );
}
