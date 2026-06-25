/** Build the "About" panel: what this is, data source, and the disclaimer. */
export function buildAboutPanel(total: number): HTMLElement {
  const el = document.createElement('div');
  el.id = 'about';
  el.innerHTML = `
    <h2>Space Debris Visualizer</h2>
    <p>An animated view of the <b>${total.toLocaleString()}</b> trackable
    objects currently on orbit — payloads, spent rocket bodies, and debris —
    propagated in real time with SGP4.</p>
    <p>Filter by object type or orbit regime, and highlight the major debris
    events (Fengyun-1C, Cosmos 2251, Iridium 33, Cosmos 1408) using the
    toolbar.</p>
    <dl class="about-meta">
      <dt>Orbits</dt><dd>satellite.js (SGP4), sharded across Web Workers</dd>
      <dt>Globe</dt><dd>CesiumJS</dd>
      <dt>Elements</dt><dd>Space-Track OMM (current epoch)</dd>
    </dl>
    <p class="about-disclaimer">Illustrative, not operational. Positions are
    approximate and must not be used for collision avoidance or any
    operational purpose.</p>
  `;
  return el;
}
