import { CLOUDS } from './clouds';

/** Build the on-screen legend listing each cloud, its color, and object count. */
export function buildLegend(counts: Record<string, number>): void {
  const el = document.createElement('div');
  el.id = 'legend';

  const cloudRows = CLOUDS.map((c) => {
    const n = counts[c.id] ?? 0;
    return `<div class="legend-row" title="${c.event}">
      <span class="swatch" style="background:${c.color}"></span>
      <span class="legend-label">${c.label}</span>
      <span class="legend-count">${n.toLocaleString()}</span>
    </div>`;
  }).join('');

  el.innerHTML = `
    <h2>Space Debris Clouds</h2>
    ${cloudRows}
    <div class="legend-row" title="International Space Station — reference object">
      <span class="swatch" style="background:#ffffff"></span>
      <span class="legend-label">ISS</span>
      <span class="legend-count">1</span>
    </div>
    <p class="legend-note">Illustrative, not operational. Positions propagated
    with SGP4 from public TLE data.</p>
  `;

  document.body.appendChild(el);
}
