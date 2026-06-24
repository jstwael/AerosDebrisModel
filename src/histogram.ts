import * as satellite from 'satellite.js';
import type { TleRecord } from './tle-parser';

// Standard gravitational parameter and Earth equatorial radius.
const MU = 398600.4418; // km^3 / s^2
const RE = 6378.137; // km

/**
 * Mean orbital altitude (km) derived from the TLE mean motion. This gives each
 * object one stable "shell" value, independent of where it currently is in its
 * (possibly eccentric) orbit — the right metric for a congestion histogram.
 */
export function meanAltitudeKm(rec: TleRecord): number {
  const satrec = satellite.twoline2satrec(rec.line1, rec.line2);
  const nRadPerSec = satrec.no / 60; // satrec.no is radians per minute
  const a = Math.cbrt(MU / (nRadPerSec * nRadPerSec)); // semi-major axis (km)
  return a - RE;
}

export interface AltBin {
  lowKm: number;
  highKm: number;
  count: number;
}

export interface Histogram {
  bins: AltBin[]; // populated range only, low→high
  peak: AltBin; // densest band
  total: number;
}

/** Bin objects by mean altitude and find the densest band. */
export function computeHistogram(records: TleRecord[], binKm = 100): Histogram {
  const alts = records
    .map(meanAltitudeKm)
    .filter((a) => Number.isFinite(a) && a > 0 && a < 3000);

  const maxAlt = Math.max(...alts, binKm);
  const nBins = Math.ceil(maxAlt / binKm);
  const all: AltBin[] = Array.from({ length: nBins }, (_, i) => ({
    lowKm: i * binKm,
    highKm: (i + 1) * binKm,
    count: 0,
  }));

  for (const a of alts) {
    all[Math.min(Math.floor(a / binKm), nBins - 1)].count++;
  }

  // Trim to the populated range so the panel isn't mostly empty rows.
  const first = all.findIndex((b) => b.count > 0);
  const last = all.length - 1 - [...all].reverse().findIndex((b) => b.count > 0);
  const bins = all.slice(first, last + 1);

  let peak = bins[0];
  for (const b of bins) if (b.count > peak.count) peak = b;

  return { bins, peak, total: alts.length };
}

/** Build the on-screen altitude-density panel (high altitude at top). */
export function buildHistogramPanel(records: TleRecord[]): void {
  const { bins, peak } = computeHistogram(records, 100);
  const maxCount = Math.max(...bins.map((b) => b.count));

  const rows = [...bins]
    .reverse() // high altitude on top
    .map((b) => {
      const pct = (b.count / maxCount) * 100;
      const isPeak = b === peak;
      return `<div class="hist-row${isPeak ? ' hist-peak' : ''}">
        <span class="hist-alt">${b.lowKm}–${b.highKm}</span>
        <span class="hist-bar-wrap"><span class="hist-bar" style="width:${pct.toFixed(1)}%"></span></span>
        <span class="hist-num">${b.count.toLocaleString()}</span>
      </div>`;
    })
    .join('');

  const el = document.createElement('div');
  el.id = 'histogram';
  el.innerHTML = `
    <h2>Objects by Altitude <span class="hist-unit">(km)</span></h2>
    <div class="hist-rows">${rows}</div>
    <p class="hist-callout">Most congested shell:
      <b>${peak.lowKm}–${peak.highKm} km</b> — ${peak.count.toLocaleString()} objects</p>
  `;
  document.body.appendChild(el);
}
