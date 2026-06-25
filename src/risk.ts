import { altitudeKm, type CatalogObject } from './catalog';
import { barRows, section, type Bar } from './charts';

// --- Phase 10.1: spatial density profile -----------------------------------
// A density-first view of collision risk: instead of raw object counts (the
// Charts drawer already shows those), bin the catalog into thin altitude shells
// and divide by each shell's *volume*, giving number density n(h). Because a
// high shell encloses a far larger volume than a low one, the densest shell is
// not the same as the most populous one — that's the point this chart makes,
// and it tells the later screening passes where to look.
//
// This is an educational, deterministic view of the current element set — not
// an operational probability-of-collision estimate.

const RE = 6378.137; // km, Earth equatorial radius (matches catalog.ts)

const SHELL_KM = 50; // default altitude bin (km)
const MAX_KM = 2000; // density peaks in LEO; higher shells fold into one note
/** Display number density in objects per 10⁹ km³ so the numbers stay readable. */
const DENSITY_SCALE = 1e9;

/** Volume (km³) of the spherical shell between two altitudes (km above RE). */
function shellVolume(altInner: number, altOuter: number): number {
  const rIn = RE + altInner;
  const rOut = RE + altOuter;
  return (4 * Math.PI / 3) * (rOut ** 3 - rIn ** 3);
}

export interface ShellDensity {
  /** Bin index (shell = [index*SHELL_KM, (index+1)*SHELL_KM) km). */
  index: number;
  altInner: number;
  altOuter: number;
  count: number;
  /** Number density in objects per 10⁹ km³. */
  density: number;
}

/** Bin the catalog into altitude shells and compute number density per shell. */
export function computeShellDensity(catalog: CatalogObject[]): {
  shells: ShellDensity[];
  above: number;
  peak: number;
} {
  const nBins = MAX_KM / SHELL_KM;
  const counts = new Array<number>(nBins).fill(0);
  let above = 0;

  for (const o of catalog) {
    const a = altitudeKm(o.omm);
    if (!Number.isFinite(a) || a < 0) continue;
    if (a >= MAX_KM) {
      above++;
      continue;
    }
    counts[Math.floor(a / SHELL_KM)]++;
  }

  const shells: ShellDensity[] = counts.map((count, index) => {
    const altInner = index * SHELL_KM;
    const altOuter = altInner + SHELL_KM;
    const density = (count / shellVolume(altInner, altOuter)) * DENSITY_SCALE;
    return { index, altInner, altOuter, count, density };
  });

  let peak = 0;
  for (let i = 1; i < nBins; i++) if (shells[i].density > shells[peak].density) peak = i;

  return { shells, above, peak };
}

/** Build the on-demand Risk panel (Phase 10.1: spatial density profile). */
export function buildRiskPanel(catalog: CatalogObject[]): HTMLElement {
  const { shells, above, peak } = computeShellDensity(catalog);
  const peakShell = shells[peak];

  // Highest shell first, so the chart reads top-down like the altitude
  // histogram in the Charts drawer.
  const bars: Bar[] = [];
  for (let i = shells.length - 1; i >= 0; i--) {
    const s = shells[i];
    bars.push({
      label: `${s.altInner}–${s.altOuter}`,
      value: Math.round(s.density * 10) / 10,
      highlight: i === peak,
    });
  }

  const densityFooter =
    `Peak number density: <b>${peakShell.altInner}–${peakShell.altOuter} km</b> ` +
    `at ~${peakShell.density.toFixed(0)} objects per 10⁹ km³ ` +
    `(${peakShell.count.toLocaleString()} objects in this 50 km shell).`;

  const el = document.createElement('div');
  el.id = 'risk';
  el.innerHTML = `
    <h2>Collision Risk</h2>
    <p class="risk-intro">
      Educational, deterministic screening of the current element set — not an
      operational probability-of-collision estimate. We start by mapping where
      objects are densest, which tells the close-approach screening where to look.
    </p>
    ${section(
      'Number density <span class="hist-unit">objects / 10⁹ km³</span>',
      `<div class="hist-rows">${barRows(bars)}</div>`,
      densityFooter,
    )}
    <p class="risk-note">
      Density divides each 50 km shell's object count by its <em>volume</em>, so
      the busiest shell here can differ from the tallest bar in the raw altitude
      histogram. Shells thin out with altitude, so the densest band sits in low
      Earth orbit. ${above.toLocaleString()} objects orbit above ${MAX_KM} km
      (sparse by volume) and are omitted from this profile.
    </p>
  `;
  return el;
}
