import type { CatalogObject } from './catalog';
import { PropagatorPool } from './propagator-pool';
import type { SieveResultData } from './sieve';
import type { ConjRecord, ConjResponse } from './conjunction.worker';

// Phase 10.4 — fine close-approach detection. Takes the closest-MOID candidate
// pairs from the sieve (10.3), fine-screens a bounded number of them over the
// time window in worker-sharded SGP4 TCA searches, and reports the approaches
// found. Bounded + sharded so it always finishes in a few seconds; honest about
// being a deterministic screen of one element snapshot, not operational Pc.

/** Default cap on pairs fine-screened (the geometrically closest), for speed. */
const DEFAULT_MAX_PAIRS = 5000;
const DEFAULT_WINDOW_H = 24;
const DEFAULT_SECONDARY_KM = 5;

export interface Approach {
  aName: string;
  aNorad: number;
  bName: string;
  bNorad: number;
  distKm: number;
  /** Hours into the screening window. */
  tHours: number;
  altKm: number;
  /** ECEF metres at closest approach (globe hotspot). */
  ex: number;
  ey: number;
  ez: number;
  /** Probability of collision (Phase 11.5), when computed. */
  pc?: number;
}

export interface ConjResultData {
  screened: number;
  windowH: number;
  primaryKm: number;
  secondaryKm: number;
  displayGateKm: number;
  underPrimary: number;
  underSecondary: number;
  /** Closest approaches found (within the display gate), miss-distance ascending. */
  approaches: Approach[];
  elapsedMs: number;
  /** Top altitude shells (50 km) the approaches concentrate in. */
  hotShells: { altInner: number; count: number }[];
}

export interface ConjOptions {
  maxPairs?: number;
  t0Ms?: number;
  /** Screening window length (hours). */
  windowH?: number;
  /** Secondary (flag) threshold in km; primary is one fifth of it. */
  secondaryKm?: number;
}

export interface ScreenParams {
  t0Ms: number;
  windowS: number;
  primaryKm: number;
  secondaryKm: number;
  displayGateKm: number;
}

/**
 * Worker-sharded SGP4 close-approach search over an arbitrary set of pairs
 * (candidate-local indices into `indexMap`). Returns the raw per-pair closest
 * approaches found (within the display gate). Shared by `runConjunctions` and
 * the validation harness (which feeds it an exhaustive all-pairs set).
 */
export async function screenPairs(
  catalog: CatalogObject[],
  indexMap: number[],
  pairs: Int32Array,
  params: ScreenParams,
  onProgress?: (fraction: number) => void,
): Promise<ConjRecord[]> {
  const total = pairs.length / 2;
  if (total === 0) return [];

  const workerCount = Math.min(PropagatorPool.defaultWorkerCount(), Math.max(1, total));
  const workers: Worker[] = [];
  for (let w = 0; w < workerCount; w++) {
    workers.push(new Worker(new URL('./conjunction.worker.ts', import.meta.url), { type: 'module' }));
  }

  // Init each worker with the candidate OMMs (indexed to match the pair indices).
  const records = indexMap.map((ci) => catalog[ci].omm);
  await Promise.all(
    workers.map(
      (w) =>
        new Promise<void>((resolve) => {
          const onInit = (e: MessageEvent<ConjResponse>) => {
            if (e.data.type === 'init-done') {
              w.removeEventListener('message', onInit);
              resolve();
            }
          };
          w.addEventListener('message', onInit);
          w.postMessage({ type: 'init', records });
        }),
    ),
  );

  // Chunk the pairs and feed them through a queue so idle workers stay busy.
  const CHUNKS = Math.max(workerCount * 4, 16);
  const chunkPairs = Math.max(1, Math.ceil(total / CHUNKS));
  const ranges: [number, number][] = [];
  for (let s = 0; s < total; s += chunkPairs) ranges.push([s, Math.min(s + chunkPairs, total)]);

  let next = 0;
  let active = 0;
  let processed = 0;
  const found: ConjRecord[] = [];

  await new Promise<void>((resolve) => {
    const assign = (w: Worker): void => {
      if (next < ranges.length) {
        const [s, e] = ranges[next++];
        active++;
        const chunk = pairs.slice(s * 2, e * 2); // own buffer so it can transfer
        w.postMessage({ type: 'screen', pairs: chunk, ...params }, [chunk.buffer]);
      } else if (active === 0) {
        resolve();
      }
    };

    for (const w of workers) {
      w.onmessage = (e: MessageEvent<ConjResponse>) => {
        const m = e.data;
        if (m.type !== 'result') return;
        processed += m.processed;
        for (const r of m.records) found.push(r);
        active--;
        onProgress?.(processed / total);
        assign(w);
      };
    }

    if (ranges.length === 0) resolve();
    else for (const w of workers) assign(w);
  });

  workers.forEach((w) => w.terminate());
  return found;
}

/** Fine-screen the closest candidate pairs from a sieve result for conjunctions. */
export async function runConjunctions(
  catalog: CatalogObject[],
  sieve: SieveResultData,
  opts: ConjOptions = {},
  onProgress?: (fraction: number) => void,
): Promise<ConjResultData> {
  const maxPairs = opts.maxPairs ?? DEFAULT_MAX_PAIRS;
  const t0Ms = opts.t0Ms ?? Date.now();
  const windowS = (opts.windowH ?? DEFAULT_WINDOW_H) * 3600;
  const secondaryKm = opts.secondaryKm ?? DEFAULT_SECONDARY_KM;
  const primaryKm = secondaryKm / 5;
  // Show enough context around the flag threshold to populate the report.
  const displayGateKm = Math.max(50, secondaryKm * 20);
  const t0 = performance.now();
  if (import.meta.env.DEV) {
    (globalThis as unknown as { __convT0: number }).__convT0 = t0Ms;
  }

  const total = Math.min(maxPairs, sieve.pairs.length / 2);
  const pairs = sieve.pairs.subarray(0, total * 2);
  const { indexMap } = sieve;

  const found = await screenPairs(
    catalog,
    indexMap,
    pairs,
    { t0Ms, windowS, primaryKm, secondaryKm, displayGateKm },
    onProgress,
  );

  return assembleConjResult(catalog, indexMap, found, {
    screened: total,
    t0Ms,
    windowS,
    primaryKm,
    secondaryKm,
    displayGateKm,
    elapsedMs: performance.now() - t0,
  });
}

/** Turn raw per-pair records into the sorted, summarised report data. Shared by
 *  the bounded conjunction screen (10.4) and the exhaustive deep screen (11.4). */
export function assembleConjResult(
  catalog: CatalogObject[],
  indexMap: number[],
  found: { a: number; b: number; distKm: number; tMs: number; altKm: number; ex: number; ey: number; ez: number; pc?: number }[],
  meta: {
    screened: number;
    t0Ms: number;
    windowS: number;
    primaryKm: number;
    secondaryKm: number;
    displayGateKm: number;
    elapsedMs: number;
  },
): ConjResultData {
  const approaches: Approach[] = found
    .map((r) => {
      const A = catalog[indexMap[r.a]];
      const B = catalog[indexMap[r.b]];
      return {
        aName: A.name,
        aNorad: A.noradId,
        bName: B.name,
        bNorad: B.noradId,
        distKm: r.distKm,
        tHours: (r.tMs - meta.t0Ms) / 3600000,
        altKm: r.altKm,
        ex: r.ex,
        ey: r.ey,
        ez: r.ez,
        pc: r.pc,
      };
    })
    .sort((p, q) => p.distKm - q.distKm);

  const underPrimary = approaches.filter((a) => a.distKm < meta.primaryKm).length;
  const underSecondary = approaches.filter((a) => a.distKm < meta.secondaryKm).length;

  // Which 50 km shells the closest approaches (< secondary, else all) sit in.
  const forShells = underSecondary > 0 ? approaches.filter((a) => a.distKm < meta.secondaryKm) : approaches;
  const shellCounts = new Map<number, number>();
  for (const a of forShells) {
    const shell = Math.floor(a.altKm / 50) * 50;
    shellCounts.set(shell, 1 + (shellCounts.get(shell) ?? 0));
  }
  const hotShells = [...shellCounts.entries()]
    .map(([altInner, count]) => ({ altInner, count }))
    .sort((p, q) => q.count - p.count)
    .slice(0, 3);

  return {
    screened: meta.screened,
    windowH: meta.windowS / 3600,
    primaryKm: meta.primaryKm,
    secondaryKm: meta.secondaryKm,
    displayGateKm: meta.displayGateKm,
    underPrimary,
    underSecondary,
    approaches,
    elapsedMs: meta.elapsedMs,
    hotShells,
  };
}

const MAX_ROWS = 80;

function objLabel(name: string, norad: number): string {
  return `<span title="NORAD ${norad}">${name}</span>`;
}

/** Build the close-approach report (summary + sortable table) as a DOM element. */
export function buildConjReport(r: ConjResultData): HTMLElement {
  const wrap = document.createElement('section');
  wrap.className = 'chart conj-report';

  const hot = r.hotShells.length
    ? r.hotShells.map((s) => `${s.altInner}–${s.altInner + 50} km (${s.count})`).join(', ')
    : '—';

  if (r.approaches.length === 0) {
    wrap.innerHTML = `
      <h3>Close approaches <span class="hist-unit">${r.windowH} h window</span></h3>
      <p class="chart-footer">Fine-screened the <b>${r.screened.toLocaleString()}</b>
      closest candidate pairs over ${r.windowH} h in ${(r.elapsedMs / 1000).toFixed(1)} s.
      None came within ${r.displayGateKm} km in this snapshot — the candidates'
      orbits cross, but the two objects don't reach the crossing point together
      within the window.</p>`;
    return wrap;
  }

  const fmt = (km: number) => (km < 1 ? (km * 1000).toFixed(0) + ' m' : km.toFixed(2) + ' km');
  const pcFmt = (pc: number | undefined) => (pc && pc > 0 ? pc.toExponential(1) : pc === 0 ? '0' : '—');
  const closest = r.approaches[0];
  const hasPc = r.approaches.some((a) => a.pc !== undefined);
  // Highest-Pc conjunction — the most operationally relevant one.
  const riskiest = hasPc
    ? r.approaches.reduce((m, a) => ((a.pc ?? 0) > (m.pc ?? 0) ? a : m), r.approaches[0])
    : null;

  const rows = r.approaches
    .slice(0, MAX_ROWS)
    .map((a) => {
      const band = a.distKm < r.primaryKm ? ' conj-primary' : a.distKm < r.secondaryKm ? ' conj-secondary' : '';
      return `<tr class="conj-row${band}" data-dist="${a.distKm}" data-time="${a.tHours}" data-alt="${a.altKm}" data-pc="${a.pc ?? 0}">
        <td>${objLabel(a.aName, a.aNorad)}</td>
        <td>${objLabel(a.bName, a.bNorad)}</td>
        <td class="conj-num">${fmt(a.distKm)}</td>
        <td class="conj-num">+${a.tHours.toFixed(1)} h</td>
        <td class="conj-num">${a.altKm.toFixed(0)}</td>
        ${hasPc ? `<td class="conj-num">${pcFmt(a.pc)}</td>` : ''}
      </tr>`;
    })
    .join('');

  const flags =
    r.underSecondary > 0
      ? `<b>${r.underSecondary.toLocaleString()}</b> under ${r.secondaryKm} km ` +
        `(<b style="color:#ff6b6b">${r.underPrimary.toLocaleString()}</b> under ${r.primaryKm} km). `
      : `None under ${r.secondaryKm} km in this snapshot. `;

  const pcLine =
    riskiest && (riskiest.pc ?? 0) > 0
      ? `<p class="chart-footer">Highest collision probability: <b style="color:#ff6b6b">Pc ≈ ${pcFmt(riskiest.pc)}</b>
         for ${objLabel(riskiest.aName, riskiest.aNorad)} / ${objLabel(riskiest.bName, riskiest.bNorad)}
         (${fmt(riskiest.distKm)} miss). <span class="hist-unit">Illustrative — synthetic
         age-scaled covariance, not an operational Pc.</span></p>`
      : '';

  wrap.innerHTML = `
    <h3>Closest approaches <span class="hist-unit">${r.windowH} h window</span></h3>
    <p class="chart-footer">
      Closest approach: <b>${fmt(closest.distKm)}</b> between
      ${objLabel(closest.aName, closest.aNorad)} and ${objLabel(closest.bName, closest.bNorad)}
      at ${closest.altKm.toFixed(0)} km, +${closest.tHours.toFixed(1)} h. ${flags}
      ${r.approaches.length.toLocaleString()} pairs came within ${r.displayGateKm} km
      (of ${r.screened.toLocaleString()} closest crossing pairs screened in
      ${(r.elapsedMs / 1000).toFixed(1)} s). Concentrated in: ${hot}.
    </p>
    ${pcLine}
    <table class="conj-table">
      <thead><tr>
        <th>Object A</th><th>Object B</th>
        <th class="conj-sort conj-num" data-key="dist">Miss ▼</th>
        <th class="conj-sort conj-num" data-key="time">Time</th>
        <th class="conj-sort conj-num" data-key="alt">Alt km</th>
        ${hasPc ? '<th class="conj-sort conj-num" data-key="pc">Pc</th>' : ''}
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>
    ${r.approaches.length > MAX_ROWS ? `<p class="risk-note">Showing the ${MAX_ROWS} closest of ${r.approaches.length.toLocaleString()} approaches.</p>` : ''}`;

  // Lightweight click-to-sort on the numeric columns.
  const tbody = wrap.querySelector('tbody') as HTMLElement;
  const heads = wrap.querySelectorAll<HTMLElement>('.conj-sort');
  heads.forEach((th) => {
    th.addEventListener('click', () => {
      const key = th.dataset.key as 'dist' | 'time' | 'alt' | 'pc';
      const asc = th.dataset.dir !== 'asc';
      heads.forEach((h) => delete h.dataset.dir);
      th.dataset.dir = asc ? 'asc' : 'desc';
      const sorted = [...tbody.querySelectorAll<HTMLElement>('tr')].sort((p, q) => {
        const pv = parseFloat(p.dataset[key] as string);
        const qv = parseFloat(q.dataset[key] as string);
        return asc ? pv - qv : qv - pv;
      });
      sorted.forEach((tr) => tbody.appendChild(tr));
    });
  });

  return wrap;
}
