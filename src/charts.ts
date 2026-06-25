import {
  altitudeKm,
  OBJECT_TYPES,
  TYPE_STYLE,
  type CatalogObject,
  type ObjectType,
  type OrbitRegime,
} from './catalog';

const REGIME_ORDER: OrbitRegime[] = ['LEO', 'MEO', 'GEO', 'HEO'];
const REGIME_COLOR: Record<OrbitRegime, string> = {
  LEO: '#3ecf8e',
  MEO: '#b06bff',
  GEO: '#f2c14e',
  HEO: '#ff7a7a',
};

// Friendly names for the most common Space-Track country/operator codes.
const COUNTRY_NAMES: Record<string, string> = {
  US: 'United States',
  CIS: 'Russia / CIS',
  PRC: 'China',
  JPN: 'Japan',
  ESA: 'ESA',
  IND: 'India',
  FR: 'France',
  GER: 'Germany',
  UK: 'United Kingdom',
  CA: 'Canada',
  ITSO: 'Intelsat',
  GLOB: 'Globalstar',
  ORB: 'ORBCOMM',
  SES: 'SES',
  SKOR: 'South Korea',
  TBD: 'Unattributed',
};

export interface Bar {
  label: string;
  value: number;
  color?: string;
  highlight?: boolean;
}

export function barRows(bars: Bar[]): string {
  const max = Math.max(1, ...bars.map((b) => b.value));
  return bars
    .map((b) => {
      const style = `width:${((b.value / max) * 100).toFixed(1)}%${b.color ? `;background:${b.color}` : ''}`;
      return `<div class="hist-row${b.highlight ? ' hist-peak' : ''}">
        <span class="chart-label" title="${b.label}">${b.label}</span>
        <span class="hist-bar-wrap"><span class="hist-bar" style="${style}"></span></span>
        <span class="hist-num">${b.value.toLocaleString()}</span>
      </div>`;
    })
    .join('');
}

export function section(title: string, inner: string, footer?: string): string {
  return `<section class="chart">
    <h3>${title}</h3>
    ${inner}
    ${footer ? `<p class="chart-footer">${footer}</p>` : ''}
  </section>`;
}

/** Build the on-demand charts drawer from a static snapshot of the catalog. */
export function buildChartsPanel(catalog: CatalogObject[]): HTMLElement {
  const typeCounts = Object.fromEntries(OBJECT_TYPES.map((t) => [t, 0])) as Record<ObjectType, number>;
  const regimeCounts = { LEO: 0, MEO: 0, GEO: 0, HEO: 0 } as Record<OrbitRegime, number>;
  const countryCounts: Record<string, number> = {};
  const yearCounts: Record<number, number> = {};

  const BIN = 100;
  const MAX = 2000; // LEO focus; everything higher folds into one overflow bar
  const nBins = MAX / BIN;
  const altBins = new Array<number>(nBins).fill(0);
  let altAbove = 0;

  for (const o of catalog) {
    typeCounts[o.type]++;
    regimeCounts[o.regime]++;
    countryCounts[o.country] = 1 + (countryCounts[o.country] ?? 0);
    if (o.launchYear) yearCounts[o.launchYear] = 1 + (yearCounts[o.launchYear] ?? 0);
    const a = altitudeKm(o.omm);
    if (Number.isFinite(a) && a >= 0) {
      if (a >= MAX) altAbove++;
      else altBins[Math.floor(a / BIN)]++;
    }
  }

  // By type / regime.
  const typeBars = OBJECT_TYPES.map((t) => ({
    label: TYPE_STYLE[t].label,
    value: typeCounts[t],
    color: TYPE_STYLE[t].color,
  }));
  const regimeBars = REGIME_ORDER.map((r) => ({
    label: r,
    value: regimeCounts[r],
    color: REGIME_COLOR[r],
  }));

  // Altitude histogram (high band on top) + most-congested-shell callout.
  let peak = 0;
  for (let i = 1; i < nBins; i++) if (altBins[i] > altBins[peak]) peak = i;
  const altBars: Bar[] = [];
  if (altAbove > 0) altBars.push({ label: '>2000', value: altAbove });
  for (let i = nBins - 1; i >= 0; i--) {
    altBars.push({ label: `${i * BIN}–${(i + 1) * BIN}`, value: altBins[i], highlight: i === peak });
  }
  const altFooter =
    `Most congested shell: <b>${peak * BIN}–${(peak + 1) * BIN} km</b> ` +
    `(${altBins[peak].toLocaleString()} objects)`;

  // Top countries / operators.
  const countryBars = Object.entries(countryCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([c, v]) => ({ label: COUNTRY_NAMES[c] ?? c, value: v }));

  // Launch year (compact vertical bars).
  const years: { y: number; v: number }[] = [];
  for (let y = 1958; y <= 2026; y++) years.push({ y, v: yearCounts[y] ?? 0 });
  const yMax = Math.max(1, ...years.map((o) => o.v));
  const yearBars = years
    .map(
      (o) =>
        `<span class="year-bar" style="height:${((o.v / yMax) * 100).toFixed(1)}%" title="${o.y}: ${o.v.toLocaleString()}"></span>`,
    )
    .join('');
  const yearChart =
    `<div class="year-chart">${yearBars}</div>` +
    `<div class="year-axis"><span>1958</span><span>1992</span><span>2026</span></div>`;

  const el = document.createElement('div');
  el.id = 'charts';
  el.innerHTML = `
    <h2>Charts</h2>
    ${section('By object type', `<div class="hist-rows">${barRows(typeBars)}</div>`)}
    ${section('By orbit regime', `<div class="hist-rows">${barRows(regimeBars)}</div>`)}
    ${section('Altitude shells (km)', `<div class="hist-rows">${barRows(altBars)}</div>`, altFooter)}
    ${section('Top countries / operators', `<div class="hist-rows">${barRows(countryBars)}</div>`)}
    ${section('Objects by launch year', yearChart)}
  `;
  return el;
}
