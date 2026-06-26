import { altitudeKm, type CatalogObject, type ObjectType } from './catalog';
import { barRows, section, type Bar } from './charts';
import { runSieve, buildFunnel, objectGeom, type SieveResultData } from './sieve';
import { runConjunctions, buildConjReport, type Approach } from './conjunction';

// --- Phase 10: collision-risk analysis (Method 1, density-first) ------------
// 10.1 — spatial density profile: bin the catalog into thin altitude shells and
//        divide by each shell's volume, giving number density n(h).
// 10.2 — kinetic collision-rate model: per shell, estimate the mean relative
//        velocity ⟨v_rel⟩ empirically from real propagated velocity vectors,
//        then apply the gas-kinetic rate ∝ n · N · ⟨σ·v_rel⟩. The ranked
//        shortlist of top shells tells Phase 10.3 where to screen pairs.
//
// This is an educational, deterministic view of the current element set — not
// an operational probability-of-collision estimate, and the gas-kinetic model
// deliberately overestimates absolute rates (real orbits are correlated, not a
// well-mixed gas). We use it only to *rank* shells.

const RE = 6378.137; // km, Earth equatorial radius (matches catalog.ts)

const SHELL_KM = 50; // default altitude bin (km)
const MAX_KM = 2000; // density peaks in LEO; higher shells fold into one note
/** Display number density in objects per 10⁹ km³ so the numbers stay readable. */
const DENSITY_SCALE = 1e9;

// Nominal characteristic *radii* (km) per object type — illustrative only
// (Phase 10.2 can upgrade these to SATCAT RCS_SIZE). σ between two objects is
// π(r₁+r₂)², so debris (~10 cm) contributes a far smaller target than a rocket
// body (~3 m).
const NOMINAL_RADIUS_KM: Record<ObjectType, number> = {
  'active-payload': 0.0015, // ~1.5 m
  'inactive-payload': 0.0015,
  'rocket-body': 0.003, // ~3 m
  debris: 0.0001, // ~10 cm
  unknown: 0.0005, // ~50 cm
};

/** Random pairs sampled per shell when estimating ⟨v_rel⟩ and ⟨σ·v_rel⟩. */
const PAIR_SAMPLES = 1500;

/** Volume (km³) of the spherical shell between two altitudes (km above RE). */
function shellVolume(altInner: number, altOuter: number): number {
  const rIn = RE + altInner;
  const rOut = RE + altOuter;
  return (4 * Math.PI / 3) * (rOut ** 3 - rIn ** 3);
}

// --- Phase 11.2: residence-time spatial density -----------------------------
// A satellite on an eccentric orbit doesn't live in one shell — it sweeps from
// perigee to apogee, lingering near apogee (Kepler's 2nd law). The physically
// correct spatial density weights each object's contribution to a shell by the
// fraction of its orbital period spent there, not a single mean-altitude bin.
//
// Fraction of the period spent with geocentric radius ≤ r, for an orbit (a,e):
// with the eccentric anomaly E where cos E = (a − r)/(a·e) and the mean anomaly
// M = E − e·sin E, that cumulative fraction over a full period is M/π (perigee
// M=0 → apogee M=π retraces the same radii on the way back).

/** Cumulative fraction of the orbital period spent at geocentric radius ≤ r. */
function residenceBelow(a: number, e: number, r: number): number {
  const rp = a * (1 - e);
  const ra = a * (1 + e);
  if (r <= rp) return 0;
  if (r >= ra) return 1;
  let cosE = (a - r) / (a * e);
  if (cosE > 1) cosE = 1;
  else if (cosE < -1) cosE = -1;
  const E = Math.acos(cosE);
  return (E - e * Math.sin(E)) / Math.PI;
}

/** Fraction of the period an orbit (a,e) spends with radius in [rLo, rHi]. */
function residenceFraction(a: number, e: number, rLo: number, rHi: number): number {
  return residenceBelow(a, e, rHi) - residenceBelow(a, e, rLo);
}

export interface ShellDensity {
  /** Bin index (shell = [index*SHELL_KM, (index+1)*SHELL_KM) km). */
  index: number;
  altInner: number;
  altOuter: number;
  count: number;
  /** Residence-time-weighted object-equivalents resident in the shell. */
  effectiveCount?: number;
  /** Shell volume (km³). */
  volume: number;
  /** Number density in objects per 10⁹ km³. */
  density: number;
}

/**
 * Bin the catalog into altitude shells and compute residence-time number
 * density per shell: each object contributes the fraction of its period spent
 * in the shell, so eccentric orbits spread across the shells they sweep through.
 */
export function computeShellDensity(catalog: CatalogObject[]): {
  shells: ShellDensity[];
  above: number;
  peak: number;
} {
  const nBins = MAX_KM / SHELL_KM;
  const counts = new Array<number>(nBins).fill(0); // raw mean-altitude counts
  const eff = new Array<number>(nBins).fill(0); // residence-weighted
  let above = 0; // objects whose perigee never dips into the profile

  for (const o of catalog) {
    const g = objectGeom(o.omm);
    const a = (g.rp + g.ra) / 2;
    const e = g.ecc;
    if (!Number.isFinite(a) || a <= 0) continue;
    if (g.rp - RE >= MAX_KM) {
      above++;
      continue;
    }

    const meanAlt = a - RE;
    if (meanAlt >= 0 && meanAlt < MAX_KM) counts[Math.floor(meanAlt / SHELL_KM)]++;

    if (e < 1e-6) {
      // Circular: all residence in the shell holding its (single) altitude.
      if (meanAlt >= 0 && meanAlt < MAX_KM) eff[Math.floor(meanAlt / SHELL_KM)] += 1;
      continue;
    }
    // Distribute over the shells the orbit actually sweeps through.
    const iLo = Math.max(0, Math.floor((g.rp - RE) / SHELL_KM));
    const iHi = Math.min(nBins - 1, Math.floor((g.ra - RE) / SHELL_KM));
    for (let i = iLo; i <= iHi; i++) {
      const f = residenceFraction(a, e, RE + i * SHELL_KM, RE + (i + 1) * SHELL_KM);
      if (f > 0) eff[i] += f;
    }
  }

  const shells: ShellDensity[] = eff.map((effectiveCount, index) => {
    const altInner = index * SHELL_KM;
    const altOuter = altInner + SHELL_KM;
    const volume = shellVolume(altInner, altOuter);
    const density = (effectiveCount / volume) * DENSITY_SCALE;
    return { index, altInner, altOuter, count: counts[index], effectiveCount, volume, density };
  });

  let peak = 0;
  for (let i = 1; i < nBins; i++) if (shells[i].density > shells[peak].density) peak = i;

  return { shells, above, peak };
}

export interface ShellRisk extends ShellDensity {
  /** Empirical mean relative velocity in the shell (km/s). */
  vRelKmS: number;
  /** Gas-kinetic collision-rate index ∝ n · N · ⟨σ·v_rel⟩ (relative units). */
  rate: number;
}

/**
 * Phase 10.2 — per-shell kinetic collision rate. `velEci` is ECI velocity
 * triplets (km/s) per catalog object, from `PropagatorPool.sampleVelocities`.
 * Returns the shells, the peak-rate shell, and a ranked shortlist (highest
 * rate first) for Phase 10.3's candidate screening.
 */
export function computeKineticRisk(
  catalog: CatalogObject[],
  velEci: Float64Array,
): { shells: ShellRisk[]; above: number; peak: number; ranked: ShellRisk[] } {
  const nBins = MAX_KM / SHELL_KM;
  const members: number[][] = Array.from({ length: nBins }, () => []);
  let above = 0;

  for (let idx = 0; idx < catalog.length; idx++) {
    const a = altitudeKm(catalog[idx].omm);
    if (!Number.isFinite(a) || a < 0) continue;
    if (a >= MAX_KM) {
      above++;
      continue;
    }
    members[Math.floor(a / SHELL_KM)].push(idx);
  }

  const shells: ShellRisk[] = members.map((mem, index) => {
    const altInner = index * SHELL_KM;
    const altOuter = altInner + SHELL_KM;
    const volume = shellVolume(altInner, altOuter);
    const count = mem.length;
    const density = (count / volume) * DENSITY_SCALE;

    let vRelKmS = 0;
    let rate = 0;
    if (count >= 2) {
      // Estimate ⟨v_rel⟩ and ⟨σ·v_rel⟩ from random pairs of real velocity
      // vectors. Objects sit at random orbital phases, so a snapshot of their
      // instantaneous velocities samples the closing-speed distribution.
      let sumV = 0;
      let sumSigmaV = 0;
      let valid = 0;
      for (let s = 0; s < PAIR_SAMPLES; s++) {
        const ai = mem[(Math.random() * count) | 0];
        const bi = mem[(Math.random() * count) | 0];
        if (ai === bi) continue;
        const ax = velEci[ai * 3];
        const bx = velEci[bi * 3];
        if (Number.isNaN(ax) || Number.isNaN(bx)) continue;
        const dx = ax - bx;
        const dy = velEci[ai * 3 + 1] - velEci[bi * 3 + 1];
        const dz = velEci[ai * 3 + 2] - velEci[bi * 3 + 2];
        const v = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const r = NOMINAL_RADIUS_KM[catalog[ai].type] + NOMINAL_RADIUS_KM[catalog[bi].type];
        const sigma = Math.PI * r * r; // km²
        sumV += v;
        sumSigmaV += sigma * v;
        valid++;
      }
      if (valid > 0) {
        vRelKmS = sumV / valid;
        const meanSigmaV = sumSigmaV / valid;
        const n = count / volume; // objects per km³ (raw)
        rate = n * count * meanSigmaV; // ∝ collisions / s (relative units)
      }
    }

    return { index, altInner, altOuter, count, volume, density, vRelKmS, rate };
  });

  let peak = 0;
  for (let i = 1; i < nBins; i++) if (shells[i].rate > shells[peak].rate) peak = i;
  const ranked = shells.filter((s) => s.rate > 0).sort((a, b) => b.rate - a.rate);

  return { shells, above, peak, ranked };
}

/** Density chart bars (highest shell first, peak highlighted). */
function densitySection(shells: ShellDensity[], peak: number, above: number): string {
  const peakShell = shells[peak];
  const bars: Bar[] = [];
  for (let i = shells.length - 1; i >= 0; i--) {
    const s = shells[i];
    bars.push({
      label: `${s.altInner}–${s.altOuter}`,
      value: Math.round(s.density * 10) / 10,
      highlight: i === peak,
    });
  }
  const eff = peakShell.effectiveCount ?? peakShell.count;
  const footer =
    `Peak number density: <b>${peakShell.altInner}–${peakShell.altOuter} km</b> ` +
    `at ~${peakShell.density.toFixed(0)} objects per 10⁹ km³ ` +
    `(~${eff.toFixed(0)} object-equivalents by residence time in this 50 km shell).`;

  return (
    section(
      'Number density <span class="hist-unit">objects / 10⁹ km³</span>',
      `<div class="hist-rows">${barRows(bars)}</div>`,
      footer,
    ) +
    `<p class="risk-note">
      Density divides each 50 km shell's population by its <em>volume</em>, and
      weights each object by the fraction of its orbit's period spent in the
      shell (residence time) — so an eccentric object that merely sweeps through
      is counted in proportion to the time it lingers there, not as a whole
      object in its mean-altitude bin. Shells thin out with altitude, so the
      densest band sits in low Earth orbit. ${above.toLocaleString()} objects
      have their perigee above ${MAX_KM} km and never enter this profile.
    </p>`
  );
}

/** Build the Phase 10.2 kinetic-rate section from a computed risk result. */
function kineticSection(risk: ReturnType<typeof computeKineticRisk>): string {
  const { shells, peak, ranked } = risk;
  const peakShell = shells[peak];
  const maxRate = peakShell.rate || 1;

  // Relative collision-rate index (peak = 100), highest shell first.
  const bars: Bar[] = [];
  for (let i = shells.length - 1; i >= 0; i--) {
    const s = shells[i];
    bars.push({
      label: `${s.altInner}–${s.altOuter}`,
      value: Math.round((s.rate / maxRate) * 100),
      highlight: i === peak,
    });
  }

  const top = ranked.slice(0, 3);
  const footer =
    `Highest kinetic collision rate: <b>${peakShell.altInner}–${peakShell.altOuter} km</b>, ` +
    `with empirical mean relative velocity ⟨v_rel⟩ ≈ ${peakShell.vRelKmS.toFixed(1)} km/s.`;
  const shortlist = top.length
    ? `<p class="risk-rank">Top shells flagged for close-approach screening (Phase 10.3): ` +
      top.map((s) => `<b>${s.altInner}–${s.altOuter} km</b>`).join(', ') +
      `.</p>`
    : '';

  return (
    section(
      'Kinetic collision rate <span class="hist-unit">relative index, peak = 100</span>',
      `<div class="hist-rows">${barRows(bars)}</div>`,
      footer,
    ) +
    shortlist +
    `<p class="risk-note">
      Rate ∝ n · N · ⟨σ·v_rel⟩ per shell: number density × population × the
      mean of cross-section σ = π(r₁+r₂)² times the relative speed of randomly
      paired objects, using their real propagated velocity vectors and nominal
      object sizes. The gas-kinetic model assumes a well-mixed population, so it
      <em>overestimates</em> absolute rates — it is used here only to rank shells.
    </p>`
  );
}

export interface RiskPanelOptions {
  /** Called with the close approaches found, to highlight hotspots on the globe. */
  onConjunctions?: (approaches: Approach[]) => void;
}

export interface RiskPanel {
  element: HTMLElement;
  /** Fill in the Phase 10.2 kinetic section once velocities are sampled. */
  setKinetic(velEci: Float64Array): void;
  /** Latest Phase 10.3 sieve result, once the user has run it (for 10.4). */
  sieveResult?: SieveResultData;
}

/** Mount the Phase 10.4 close-approach controls once a sieve result exists. */
function mountConjunctionSection(
  container: HTMLElement,
  catalog: CatalogObject[],
  sieve: SieveResultData,
  opts: RiskPanelOptions,
): void {
  container.innerHTML = `
    <p class="risk-sieve-lead">
      Fine-screen the closest crossing pairs with an adaptive SGP4 search to find
      their actual closest approach, flagging any under the threshold (and one
      fifth of it). Sub-5 km events are rare, so a bounded sample is screened for
      browser speed; the closest approaches found are listed and pinned on the globe.
    </p>
    <div class="risk-controls">
      <label>Window
        <select class="ctl-window">
          <option value="12">12 h</option>
          <option value="24" selected>24 h</option>
          <option value="48">48 h</option>
        </select>
      </label>
      <label>Flag under
        <select class="ctl-thresh">
          <option value="5" selected>5 km</option>
          <option value="10">10 km</option>
          <option value="25">25 km</option>
        </select>
      </label>
    </div>
    <button class="risk-btn" type="button">Detect close approaches</button>
    <button class="risk-btn risk-btn-deep" type="button">Deep screen — all pairs (slower, exhaustive)</button>
    <p class="risk-progress" hidden></p>
    <div class="risk-results"></div>`;

  const btn = container.querySelector('.risk-btn') as HTMLButtonElement;
  const deepBtn = container.querySelector('.risk-btn-deep') as HTMLButtonElement;
  const progress = container.querySelector('.risk-progress') as HTMLElement;
  const results = container.querySelector('.risk-results') as HTMLElement;
  const windowSel = container.querySelector('.ctl-window') as HTMLSelectElement;
  const threshSel = container.querySelector('.ctl-thresh') as HTMLSelectElement;

  btn.addEventListener('click', async () => {
    btn.disabled = true;
    deepBtn.disabled = true;
    progress.hidden = false;
    progress.textContent = 'Propagating candidates… 0%';
    results.innerHTML = '';
    const windowH = Number(windowSel.value);
    const secondaryKm = Number(threshSel.value);
    try {
      const res = await runConjunctions(catalog, sieve, { windowH, secondaryKm }, (f) => {
        progress.textContent = `Propagating candidates… ${Math.round(f * 100)}%`;
      });
      progress.hidden = true;
      results.replaceChildren(buildConjReport(res));
      opts.onConjunctions?.(res.approaches);
    } catch (err) {
      console.error(err);
      progress.textContent = 'Detection failed — see console.';
    } finally {
      btn.disabled = false;
      deepBtn.disabled = false;
    }
  });

  // Phase 11.4: exhaustive screen via the analytic time filter — no MOID cap, so
  // it recovers the real approaches the bounded screen misses.
  deepBtn.addEventListener('click', async () => {
    btn.disabled = true;
    deepBtn.disabled = true;
    progress.hidden = false;
    progress.textContent = 'Deep screening (analytic time filter)… 0%';
    results.innerHTML = '';
    const windowH = Number(windowSel.value);
    const secondaryKm = Number(threshSel.value);
    try {
      const { runDeepScreen } = await import('./deepscreen');
      const res = await runDeepScreen(catalog, sieve.shells, { windowH, secondaryKm }, (f) => {
        progress.textContent = `Deep screening (analytic time filter)… ${Math.round(f * 100)}%`;
      });
      progress.hidden = true;
      const report = buildConjReport(res);
      const lead = document.createElement('p');
      lead.className = 'risk-note';
      lead.style.marginTop = '0';
      lead.innerHTML =
        `Exhaustive screen of all ${(res.candidateCount * (res.candidateCount - 1) / 2).toLocaleString()} ` +
        `candidate pairs via the analytic time filter; ${res.flagged.toLocaleString()} survived to a fine ` +
        `SGP4 check.`;
      results.replaceChildren(lead, report);
      opts.onConjunctions?.(res.approaches);
    } catch (err) {
      console.error(err);
      progress.textContent = 'Deep screen failed — see console.';
    } finally {
      btn.disabled = false;
      deepBtn.disabled = false;
    }
  });
}

/** Build the Phase 10.3 sieve section: a button that screens the top shells. */
function mountSieveSection(
  slot: Element,
  catalog: CatalogObject[],
  ranked: ShellRisk[],
  api: RiskPanel,
  opts: RiskPanelOptions,
): void {
  // Up to 4 shells are offered; the default is the top 3 from 10.2's ranking.
  const maxShells = Math.min(4, ranked.length);
  const shellOf = (s: ShellRisk) => ({ index: s.index, altInner: s.altInner, altOuter: s.altOuter });

  slot.innerHTML = `
    <section class="chart">
      <h3>Candidate sieve <span class="hist-unit">Phase 10.3</span></h3>
      <p class="risk-sieve-lead">
        Screen the top risk shells for object pairs whose orbits can ever come
        close, using two cheap geometric filters (perigee/apogee overlap, then
        orbit-path MOID) in Web Workers.
      </p>
      <div class="risk-controls">
        <label>Shells
          <select class="ctl-shells">
            ${[2, 3, 4]
              .filter((n) => n <= maxShells)
              .map((n) => `<option value="${n}"${n === 3 ? ' selected' : ''}>Top ${n}</option>`)
              .join('')}
          </select>
        </label>
      </div>
      <button class="risk-btn" type="button">Run candidate sieve</button>
      <p class="risk-progress" hidden></p>
      <div class="risk-results"></div>
      <div class="risk-conj"></div>
    </section>`;

  const btn = slot.querySelector('.risk-btn') as HTMLButtonElement;
  const progress = slot.querySelector('.risk-progress') as HTMLElement;
  const results = slot.querySelector('.risk-results') as HTMLElement;
  const conj = slot.querySelector('.risk-conj') as HTMLElement;
  const shellsSel = slot.querySelector('.ctl-shells') as HTMLSelectElement;

  btn.addEventListener('click', async () => {
    btn.disabled = true;
    progress.hidden = false;
    progress.textContent = 'Screening… 0%';
    results.innerHTML = '';
    conj.innerHTML = '';
    const top = ranked.slice(0, Number(shellsSel.value)).map(shellOf);
    try {
      const res = await runSieve(catalog, top, {}, (f) => {
        progress.textContent = `Screening… ${Math.round(f * 100)}%`;
      });
      api.sieveResult = res;
      if (import.meta.env.DEV) {
        (globalThis as unknown as { __sieve: SieveResultData }).__sieve = res;
      }
      progress.hidden = true;
      results.innerHTML = buildFunnel(res);
      // Phase 10.4 becomes available once we have candidate pairs to screen.
      if (res.pairs.length > 0) mountConjunctionSection(conj, catalog, res, opts);
    } catch (err) {
      console.error(err);
      progress.textContent = 'Sieve failed — see console.';
    } finally {
      btn.disabled = false;
    }
  });
}

/** Build the on-demand Risk panel (density now; kinetic + sieve filled async). */
export function buildRiskPanel(
  catalog: CatalogObject[],
  opts: RiskPanelOptions = {},
): RiskPanel {
  const { shells, above, peak } = computeShellDensity(catalog);

  const el = document.createElement('div');
  el.id = 'risk';
  el.innerHTML = `
    <h2>Collision Risk</h2>
    <p class="risk-intro">
      Educational, deterministic screening of the current element set — not an
      operational probability-of-collision estimate. We map where objects are
      densest, estimate a kinetic collision rate to rank the shells, then sieve
      the busiest ones down to a tractable set of close-approach candidates.
    </p>
    ${densitySection(shells, peak, above)}
    <div id="risk-kinetic">${section(
      'Kinetic collision rate',
      '<p class="risk-note">Sampling orbital velocities…</p>',
    )}</div>
    <div id="risk-sieve"></div>
  `;

  const api: RiskPanel = { element: el, setKinetic };

  function setKinetic(velEci: Float64Array): void {
    const risk = computeKineticRisk(catalog, velEci);
    const kSlot = el.querySelector('#risk-kinetic');
    if (kSlot) kSlot.innerHTML = kineticSection(risk);
    const sSlot = el.querySelector('#risk-sieve');
    if (sSlot) mountSieveSection(sSlot, catalog, risk.ranked, api, opts);
  }

  return api;
}
