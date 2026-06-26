import { altitudeKm, NOMINAL_RADIUS_KM, type CatalogObject } from './catalog';
import { PropagatorPool } from './propagator-pool';
import type { ShellRange } from './sieve';
import { assembleConjResult, type ConjResultData } from './conjunction';
import type { DeepRecord, DeepResponse } from './deepscreen.worker';

// Phase 11.4 (scaled) — exhaustive conjunction screening orchestrator. Gathers
// the candidate objects in the top risk shells and screens the *whole* pair
// space through the fused radial → MOID → time filters in workers, fine-SGP4ing
// only the survivors. Unlike the deployed bounded screen (10.4), nothing is
// capped by MOID rank, so it recovers the approaches that the MOID cap drops.

const DEFAULT_WINDOW_H = 24;
const DEFAULT_SECONDARY_KM = 5;
// Node-coincidence gate. 20 s balances recall vs runtime: the harness measures
// ~56% end-to-end recall of true <5 km approaches in ~49 s (vs the MOID cap's
// ~0%). A 30 s gate lifts the filter's own recall to ~84% but roughly triples
// the fine-search survivors and runtime, so it isn't worth it for the UI.
const DEFAULT_GATE_S = 20;
const DEFAULT_DSTORE_KM = 8; // MOID threshold for candidate pairs
const SEARCH_HALF_S = 45; // fine-search half-window (absorbs fixed-plane drift)

export interface DeepOptions {
  windowH?: number;
  secondaryKm?: number;
  gateS?: number;
  dStoreKm?: number;
  t0Ms?: number;
}

export interface DeepResultData extends ConjResultData {
  candidateCount: number;
  flagged: number;
}

/** Catalog indices of objects whose mean altitude lies in one of the shells. */
function candidateIndices(catalog: CatalogObject[], ranges: ShellRange[]): number[] {
  const out: number[] = [];
  for (let k = 0; k < catalog.length; k++) {
    const a = altitudeKm(catalog[k].omm);
    if (!Number.isFinite(a) || a < 0) continue;
    for (const r of ranges) {
      if (a >= r.altInner && a < r.altOuter) {
        out.push(k);
        break;
      }
    }
  }
  return out;
}

/** Run the exhaustive deep screen over the candidate pair space. */
export async function runDeepScreen(
  catalog: CatalogObject[],
  shells: ShellRange[],
  opts: DeepOptions = {},
  onProgress?: (fraction: number) => void,
): Promise<DeepResultData> {
  const t0 = performance.now();
  const t0Ms = opts.t0Ms ?? Date.now();
  const windowS = (opts.windowH ?? DEFAULT_WINDOW_H) * 3600;
  const secondaryKm = opts.secondaryKm ?? DEFAULT_SECONDARY_KM;
  const primaryKm = secondaryKm / 5;
  const displayGateKm = Math.max(50, secondaryKm * 20);
  const gateS = opts.gateS ?? DEFAULT_GATE_S;
  const dStoreKm = opts.dStoreKm ?? DEFAULT_DSTORE_KM;

  const indexMap = candidateIndices(catalog, shells);
  const M = indexMap.length;
  const records = indexMap.map((ci) => catalog[ci].omm);
  const radii = Float64Array.from(indexMap, (ci) => NOMINAL_RADIUS_KM[catalog[ci].type]);

  const workerCount = Math.min(PropagatorPool.defaultWorkerCount(), Math.max(1, M));
  const workers: Worker[] = [];
  for (let w = 0; w < workerCount; w++) {
    workers.push(new Worker(new URL('./deepscreen.worker.ts', import.meta.url), { type: 'module' }));
  }

  // Init: each worker builds satrecs + geometry + phasing for the full candidate
  // set at t0 (so pairs spanning any slice can be screened).
  await Promise.all(
    workers.map(
      (w) =>
        new Promise<void>((resolve) => {
          const onInit = (e: MessageEvent<DeepResponse>) => {
            if (e.data.type === 'init-done') {
              w.removeEventListener('message', onInit);
              resolve();
            }
          };
          w.addEventListener('message', onInit);
          w.postMessage({ type: 'init', records, radii, t0Ms });
        }),
    ),
  );

  // Split the outer index range into chunks; idle workers pull the next, which
  // balances the triangular pair workload.
  const CHUNKS = Math.max(workerCount * 6, 48);
  const chunkSize = Math.max(1, Math.ceil(M / CHUNKS));
  const ranges: [number, number][] = [];
  for (let s = 0; s < M; s += chunkSize) ranges.push([s, Math.min(s + chunkSize, M)]);

  let next = 0;
  let active = 0;
  let done = 0;
  let flagged = 0;
  const found: DeepRecord[] = [];

  await new Promise<void>((resolve) => {
    const assign = (w: Worker): void => {
      if (next < ranges.length) {
        const [iStart, iEnd] = ranges[next++];
        active++;
        w.postMessage({
          type: 'screen',
          iStart,
          iEnd,
          dStoreKm,
          gateS,
          windowS,
          searchHalfS: SEARCH_HALF_S,
          secondaryKm,
          displayGateKm,
          t0Ms,
        });
      } else if (active === 0) {
        resolve();
      }
    };

    for (const w of workers) {
      w.onmessage = (e: MessageEvent<DeepResponse>) => {
        const m = e.data;
        if (m.type !== 'result') return;
        flagged += m.flagged;
        for (const r of m.records) found.push(r);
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

  const base = assembleConjResult(catalog, indexMap, found, {
    screened: flagged,
    t0Ms,
    windowS,
    primaryKm,
    secondaryKm,
    displayGateKm,
    elapsedMs: performance.now() - t0,
  });
  return { ...base, candidateCount: M, flagged };
}
