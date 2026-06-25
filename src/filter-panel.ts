import {
  OBJECT_TYPES,
  TYPE_STYLE,
  type ObjectType,
  type OrbitRegime,
} from './catalog';
import { CLOUDS } from './clouds';
import { TYPE_DEFINITIONS, REGIME_DEFINITIONS } from './definitions';
import { showDefinitionCard } from './info-card';

const REGIMES: { id: OrbitRegime; label: string; hint: string }[] = [
  { id: 'LEO', label: 'LEO', hint: 'Low Earth orbit (≤ 2,000 km)' },
  { id: 'MEO', label: 'MEO', hint: 'Medium Earth orbit' },
  { id: 'GEO', label: 'GEO', hint: 'Geostationary / geosynchronous' },
  { id: 'HEO', label: 'HEO', hint: 'Highly elliptical orbit' },
];

export interface FilterState {
  types: Record<ObjectType, boolean>;
  regimes: Record<OrbitRegime, boolean>;
  highlight: boolean;
}

export interface FilterCallbacks {
  onChange(state: FilterState): void;
  onEventInfo(eventId: string): void;
}

export interface FilterPanel {
  setVisibleCount(n: number): void;
  element: HTMLElement;
}

export function buildFilterPanel(
  typeCounts: Record<ObjectType, number>,
  regimeCounts: Record<OrbitRegime, number>,
  eventCounts: Record<string, number>,
  total: number,
  cb: FilterCallbacks,
): FilterPanel {
  const state: FilterState = {
    types: Object.fromEntries(OBJECT_TYPES.map((t) => [t, true])) as Record<ObjectType, boolean>,
    regimes: { LEO: true, MEO: true, GEO: true, HEO: true },
    highlight: false,
  };

  const typeRows = OBJECT_TYPES.map(
    (t) => `<label class="filter-row" title="${TYPE_STYLE[t].label}">
      <input type="checkbox" data-type="${t}" checked>
      <span class="swatch" style="background:${TYPE_STYLE[t].color}"></span>
      <span class="filter-label">${TYPE_STYLE[t].label}</span>
      <span class="filter-count">${typeCounts[t].toLocaleString()}</span>
      <button class="legend-info" data-type-info="${t}" aria-label="What is a ${TYPE_STYLE[t].label}?">i</button>
    </label>`,
  ).join('');

  const regimeRows = REGIMES.map(
    (r) => `<label class="filter-row" title="${r.hint}">
      <input type="checkbox" data-regime="${r.id}" checked>
      <span class="filter-label">${r.label}</span>
      <span class="filter-count">${(regimeCounts[r.id] ?? 0).toLocaleString()}</span>
      <button class="legend-info" data-regime-info="${r.id}" aria-label="What is ${r.label}?">i</button>
    </label>`,
  ).join('');

  const eventRows = CLOUDS.map(
    (c) => `<div class="filter-row event-row" title="${c.event}">
      <span class="swatch" style="background:${c.color}"></span>
      <span class="filter-label">${c.label}</span>
      <span class="filter-count">${(eventCounts[c.id] ?? 0).toLocaleString()}</span>
      <button class="legend-info" data-info="${c.id}" aria-label="About ${c.label}">i</button>
    </div>`,
  ).join('');

  const el = document.createElement('div');
  el.id = 'filters';
  el.innerHTML = `
    <h2>Filters</h2>
    <div class="filter-section">
      <div class="filter-section-title">Object type</div>
      ${typeRows}
    </div>
    <div class="filter-section">
      <div class="filter-section-title">Orbit regime</div>
      ${regimeRows}
    </div>
    <div class="filter-section">
      <div class="filter-section-title">Named debris events</div>
      <label class="filter-row">
        <input type="checkbox" data-highlight checked>
        <span class="filter-label">Highlight on globe</span>
      </label>
      ${eventRows}
    </div>
    <p class="filter-footer">Showing <b id="visible-count">${total.toLocaleString()}</b>
      of ${total.toLocaleString()}</p>
    <p class="legend-note">Illustrative, not operational. Full on-orbit catalog
    propagated with SGP4 from Space-Track OMM data.</p>
  `;
  // Mounting is handled by the dock (buildDock appends the panel element).

  // default highlight on
  state.highlight = true;

  el.querySelectorAll<HTMLInputElement>('input[data-type]').forEach((box) => {
    box.addEventListener('change', () => {
      state.types[box.dataset.type as ObjectType] = box.checked;
      cb.onChange(state);
    });
  });
  el.querySelectorAll<HTMLInputElement>('input[data-regime]').forEach((box) => {
    box.addEventListener('change', () => {
      state.regimes[box.dataset.regime as OrbitRegime] = box.checked;
      cb.onChange(state);
    });
  });
  const hl = el.querySelector<HTMLInputElement>('input[data-highlight]');
  hl?.addEventListener('change', () => {
    state.highlight = hl.checked;
    cb.onChange(state);
  });
  el.querySelectorAll<HTMLElement>('.legend-info').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault(); // don't toggle a parent <label>'s checkbox
      e.stopPropagation();
      const eventId = btn.getAttribute('data-info');
      const typeId = btn.getAttribute('data-type-info') as ObjectType | null;
      const regimeId = btn.getAttribute('data-regime-info') as OrbitRegime | null;
      if (eventId) {
        cb.onEventInfo(eventId);
      } else if (typeId) {
        showDefinitionCard(TYPE_DEFINITIONS[typeId].title, TYPE_DEFINITIONS[typeId].body);
      } else if (regimeId) {
        showDefinitionCard(REGIME_DEFINITIONS[regimeId].title, REGIME_DEFINITIONS[regimeId].body);
      }
    });
  });

  const countEl = el.querySelector('#visible-count')!;

  // Apply the initial state once (e.g. highlight defaults on). Deferred to a
  // microtask so the caller's `const panel = buildFilterPanel(...)` has been
  // assigned before onChange (which may reference the returned panel) runs.
  queueMicrotask(() => cb.onChange(state));

  return {
    element: el,
    setVisibleCount(n: number) {
      countEl.textContent = n.toLocaleString();
    },
  };
}
