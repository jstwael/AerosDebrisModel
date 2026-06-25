import { CLOUDS } from './clouds';
import { OBJECT_TYPES, TYPE_STYLE, type ObjectType } from './catalog';

/**
 * Minimal by-type legend for the full catalog (Phase 8.2). Shows the color and
 * live count per object type plus the total. The richer filter UI lands in 8.3.
 */
export function buildTypeLegend(
  counts: Record<ObjectType, number>,
  total: number,
): void {
  const el = document.createElement('div');
  el.id = 'legend';

  const rows = OBJECT_TYPES.map((t) => {
    const n = counts[t] ?? 0;
    return `<div class="legend-row">
      <span class="swatch" style="background:${TYPE_STYLE[t].color}"></span>
      <span class="legend-label">${TYPE_STYLE[t].label}</span>
      <span class="legend-count">${n.toLocaleString()}</span>
    </div>`;
  }).join('');

  el.innerHTML = `
    <h2>Catalog by Type</h2>
    ${rows}
    <div class="legend-row legend-total">
      <span class="swatch" style="background:transparent"></span>
      <span class="legend-label">Total tracked</span>
      <span class="legend-count">${total.toLocaleString()}</span>
    </div>
    <p class="legend-note">Illustrative, not operational. Full on-orbit catalog
    propagated with SGP4 from Space-Track OMM data.</p>
  `;

  document.body.appendChild(el);
}

export interface LegendCallbacks {
  /** A cloud row was toggled on/off. */
  onToggle(id: string, visible: boolean): void;
  /** The ISS row was toggled on/off. */
  onToggleIss(visible: boolean): void;
  /** The info button for a cloud was clicked. */
  onInfo(id: string): void;
}

/**
 * Build the legend. Each row doubles as a visibility toggle (click to show/hide
 * that layer); cloud rows also have an info button that opens the event card.
 */
export function buildLegend(
  counts: Record<string, number>,
  cb: LegendCallbacks,
): void {
  const el = document.createElement('div');
  el.id = 'legend';

  const cloudRows = CLOUDS.map((c) => {
    const n = counts[c.id] ?? 0;
    return `<div class="legend-row" data-id="${c.id}" role="button" tabindex="0"
        aria-pressed="true" title="${c.event}">
      <span class="swatch" style="background:${c.color}"></span>
      <span class="legend-label">${c.label}</span>
      <span class="legend-count">${n.toLocaleString()}</span>
      <button class="legend-info" data-info="${c.id}"
        title="About this event" aria-label="About ${c.label}">i</button>
    </div>`;
  }).join('');

  el.innerHTML = `
    <h2>Space Debris Clouds</h2>
    ${cloudRows}
    <div class="legend-row" data-iss="1" role="button" tabindex="0"
        aria-pressed="true" title="International Space Station — reference object">
      <span class="swatch" style="background:#ffffff"></span>
      <span class="legend-label">ISS</span>
      <span class="legend-count">1</span>
    </div>
    <p class="legend-note">Click a row to toggle it. Illustrative, not
    operational — positions propagated with SGP4 from public TLE data.</p>
  `;

  document.body.appendChild(el);

  el.querySelectorAll<HTMLElement>('.legend-row').forEach((row) => {
    const id = row.getAttribute('data-id');
    const isIss = row.hasAttribute('data-iss');

    const toggle = (): void => {
      const next = row.getAttribute('aria-pressed') !== 'true';
      row.setAttribute('aria-pressed', String(next));
      row.classList.toggle('legend-row--off', !next);
      if (isIss) cb.onToggleIss(next);
      else if (id) cb.onToggle(id, next);
    };

    row.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('.legend-info')) return;
      toggle();
    });
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggle();
      }
    });
  });

  el.querySelectorAll<HTMLElement>('.legend-info').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btn.getAttribute('data-info');
      if (id) cb.onInfo(id);
    });
  });
}
