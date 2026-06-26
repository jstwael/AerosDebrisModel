import * as Cesium from 'cesium';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import './style.css';
import {
  loadCatalog,
  OBJECT_TYPES,
  TYPE_STYLE,
  type CatalogObject,
  type ObjectType,
  type OrbitRegime,
} from './catalog';
import { PropagatorPool } from './propagator-pool';
import { buildFilterPanel, type FilterState } from './filter-panel';
import { buildDock, ICONS } from './dock';
import { buildAboutPanel } from './about-panel';
import { buildChartsPanel } from './charts';
import { buildRiskPanel } from './risk';
import { showInfoCard } from './info-card';
import { CLOUDS } from './clouds';
import { loadTleFile } from './tle-parser';
import { validateIss } from './validate-iss';

const ISS_NORAD = 25544;

// No Ion token needed — using bundled Natural Earth II imagery.
Cesium.Ion.defaultAccessToken = '';

async function init(): Promise<void> {
  const imageryProvider = await Cesium.TileMapServiceImageryProvider.fromUrl(
    Cesium.buildModuleUrl('Assets/Textures/NaturalEarthII'),
  );

  const viewer = new Cesium.Viewer('cesiumContainer', {
    baseLayer: new Cesium.ImageryLayer(imageryProvider),
    terrainProvider: new Cesium.EllipsoidTerrainProvider(),
    baseLayerPicker: false,
    geocoder: false,
    homeButton: false,
    sceneModePicker: false,
    navigationHelpButton: false,
    animation: true,
    timeline: false, // hidden for a cleaner look; clock widget still controls time
    fullscreenButton: false,
    infoBox: false,
    selectionIndicator: false,
    // Keep the drawing buffer so the WebGL canvas can be captured for
    // screenshots / "save image". Small perf cost, fine for this project.
    contextOptions: { webgl: { preserveDrawingBuffer: true } },
  });

  viewer.camera.setView({
    destination: Cesium.Cartesian3.fromDegrees(0.0, 20.0, 25_000_000),
  });

  // Scroll-wheel/pinch zoom is on by default; add explicit +/- buttons too.
  const ctrl = viewer.scene.screenSpaceCameraController;
  ctrl.enableZoom = true;
  ctrl.minimumZoomDistance = 250_000; // 250 km — don't let the camera punch through
  const zoom = document.createElement('div');
  zoom.id = 'zoom';
  zoom.innerHTML =
    '<button id="zoom-in" type="button" aria-label="Zoom in">+</button>' +
    '<button id="zoom-out" type="button" aria-label="Zoom out">−</button>';
  document.body.appendChild(zoom);
  const zoomStep = () => Math.max(500_000, viewer.camera.positionCartographic.height * 0.35);
  zoom.querySelector('#zoom-in')!.addEventListener('click', () => viewer.camera.zoomIn(zoomStep()));
  zoom.querySelector('#zoom-out')!.addEventListener('click', () => viewer.camera.zoomOut(zoomStep()));

  // Cesium's render loop runs on requestAnimationFrame, which browsers throttle
  // to ~0 fps whenever the page reports `document.hidden` — some embedded
  // preview panes report hidden even while visible, leaving the globe black.
  // Keep a low-rate timer fallback that paints while hidden.
  setInterval(() => {
    if (document.hidden) {
      viewer.resize();
      viewer.render();
    }
  }, 200);

  // Dev-only: expose the viewer for debugging / manual frame capture.
  if (import.meta.env.DEV) {
    (globalThis as unknown as { viewer: Cesium.Viewer }).viewer = viewer;
  }

  // --- Load the full catalog -------------------------------------------------
  const catalog = await loadCatalog();

  // Dev-only: expose the catalog + satellite.js for manual validation (e.g.
  // cross-checking Phase 10.4 close-approach distances).
  if (import.meta.env.DEV) {
    (globalThis as unknown as { catalog: CatalogObject[] }).catalog = catalog;
    void import('satellite.js').then(
      (s) => ((globalThis as unknown as { satellite: typeof s }).satellite = s),
    );
  }

  // One PointPrimitiveCollection per object type (color by type; a type toggle
  // later is one collection.show). Points start hidden at the origin and get
  // their real position on the first tick.
  const collections = {} as Record<ObjectType, Cesium.PointPrimitiveCollection>;
  for (const t of OBJECT_TYPES) {
    collections[t] = viewer.scene.primitives.add(
      new Cesium.PointPrimitiveCollection(),
    );
  }

  // handles[i] is the render target for catalog[i], aligned with worker output
  // by index. The ISS is drawn as a labeled entity instead (handles[i] = null).
  const handles: (Cesium.PointPrimitive | null)[] = new Array(catalog.length);
  // pointVisible[i] tracks the regime filter (object type is gated by
  // collection.show); applyPositions only shows a point if pointVisible[i].
  const pointVisible: boolean[] = new Array(catalog.length).fill(true);

  const typeCounts = Object.fromEntries(OBJECT_TYPES.map((t) => [t, 0])) as Record<ObjectType, number>;
  const regimeCounts = { LEO: 0, MEO: 0, GEO: 0, HEO: 0 } as Record<OrbitRegime, number>;
  const eventCounts: Record<string, number> = {};

  // Named-event fragments, so the highlight toggle can recolor/enlarge them.
  const eventColor: Record<string, Cesium.Color> = {};
  for (const c of CLOUDS) eventColor[c.id] = Cesium.Color.fromCssColorString(c.color);
  const highlightHandles: {
    handle: Cesium.PointPrimitive;
    event: Cesium.Color;
    base: Cesium.Color;
  }[] = [];

  let issIndex = -1;
  const issPosition = Cesium.Cartesian3.fromDegrees(0, 0, 420_000);

  for (let i = 0; i < catalog.length; i++) {
    const obj: CatalogObject = catalog[i];
    typeCounts[obj.type]++;
    regimeCounts[obj.regime]++;
    if (obj.eventId) eventCounts[obj.eventId] = 1 + (eventCounts[obj.eventId] ?? 0);

    if (obj.noradId === ISS_NORAD) {
      issIndex = i;
      handles[i] = null;
      continue;
    }
    const baseColor = Cesium.Color.fromCssColorString(TYPE_STYLE[obj.type].color);
    const pp = collections[obj.type].add({
      position: Cesium.Cartesian3.ZERO,
      color: baseColor,
      pixelSize: 2.5,
      show: false,
    });
    handles[i] = pp;
    if (obj.eventId) {
      highlightHandles.push({ handle: pp, event: eventColor[obj.eventId], base: baseColor });
    }
  }

  // ISS as a single recognizable reference object: white, labeled entity.
  viewer.entities.add({
    name: 'ISS',
    position: new Cesium.CallbackPositionProperty(() => issPosition, false),
    point: {
      pixelSize: 9,
      color: Cesium.Color.WHITE,
      outlineColor: Cesium.Color.BLACK,
      outlineWidth: 2,
    },
    label: {
      text: 'ISS',
      font: 'bold 13px system-ui, sans-serif',
      fillColor: Cesium.Color.WHITE,
      style: Cesium.LabelStyle.FILL_AND_OUTLINE,
      outlineColor: Cesium.Color.BLACK,
      outlineWidth: 3,
      pixelOffset: new Cesium.Cartesian2(0, -18),
      verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
    },
  });

  // --- Filter panel ----------------------------------------------------------
  let lastPositions: Float64Array | null = null;

  function applyFilters(state: FilterState): void {
    // Object type → whole-collection visibility (cheap).
    for (const t of OBJECT_TYPES) collections[t].show = state.types[t];

    // Orbit regime → per-point visibility flag.
    let visible = 0;
    for (let i = 0; i < catalog.length; i++) {
      const obj = catalog[i];
      const ok = state.types[obj.type] && state.regimes[obj.regime];
      pointVisible[i] = state.regimes[obj.regime];
      if (ok) visible++;
    }

    // Named-event highlight → recolor + enlarge those fragments.
    for (const h of highlightHandles) {
      h.handle.color = state.highlight ? h.event : h.base;
      h.handle.pixelSize = state.highlight ? 4.5 : 2.5;
    }

    panel.setVisibleCount(visible);
    if (lastPositions) applyPositions(lastPositions); // refresh immediately
  }

  const panel = buildFilterPanel(typeCounts, regimeCounts, eventCounts, catalog.length, {
    onChange: applyFilters,
    onEventInfo: (id) => showInfoCard(id, eventCounts[id] ?? 0),
  });

  // Risk panel: density chart is static; the kinetic-rate section is filled in
  // once the worker pool can sample velocities (see below). Phase 10.4 close
  // approaches are highlighted on the globe as hotspot markers.
  const hotspots = viewer.scene.primitives.add(new Cesium.PointPrimitiveCollection());
  const risk = buildRiskPanel(catalog, {
    onConjunctions(approaches) {
      hotspots.removeAll();
      // Mark the closest approaches; red < 1 km, orange < 5 km, amber otherwise.
      for (const a of approaches.slice(0, 40)) {
        const color =
          a.distKm < 1 ? Cesium.Color.RED : a.distKm < 5 ? Cesium.Color.ORANGE : Cesium.Color.GOLD;
        hotspots.add({
          position: new Cesium.Cartesian3(a.ex, a.ey, a.ez),
          color,
          pixelSize: a.distKm < 1 ? 12 : a.distKm < 5 ? 9 : 6,
          outlineColor: Cesium.Color.WHITE,
          outlineWidth: 1.5,
        });
      }
    },
  });

  // Toolbar dock: panels hidden by default, opened on click (clean globe).
  buildDock([
    { id: 'filters', label: 'Filters', icon: ICONS.filter, element: panel.element },
    { id: 'charts', label: 'Charts', icon: ICONS.chart, element: buildChartsPanel(catalog) },
    { id: 'risk', label: 'Collision Risk', icon: ICONS.risk, element: risk.element },
    { id: 'about', label: 'About', icon: ICONS.info, element: buildAboutPanel(catalog.length) },
  ]);

  // --- Spin up the worker pool ----------------------------------------------
  const pool = new PropagatorPool();
  const t0 = performance.now();
  await pool.init(catalog.map((c) => c.omm));
  console.log(
    `Catalog: ${catalog.length} objects across ${pool.workerCount} workers ` +
      `(init ${Math.round(performance.now() - t0)} ms)`,
  );

  // Worker output is ECEF metres, ready for Cesium's fixed frame. Reused scratch
  // means applying ~31k positions costs no per-frame allocation: the
  // PointPrimitive setter clones the scratch into the primitive's own store.
  const scratch = new Cesium.Cartesian3();

  function applyPositions(positions: Float64Array): void {
    lastPositions = positions;
    for (let i = 0; i < handles.length; i++) {
      const base = i * 3;
      const x = positions[base];
      if (Number.isNaN(x)) {
        const h = handles[i];
        if (h && h.show) h.show = false; // decayed / failed this instant
        continue;
      }
      scratch.x = x;
      scratch.y = positions[base + 1];
      scratch.z = positions[base + 2];
      if (i === issIndex) {
        Cesium.Cartesian3.clone(scratch, issPosition);
        continue;
      }
      const h = handles[i];
      if (!h) continue;
      h.position = scratch;
      const want = pointVisible[i]; // regime filter
      if (h.show !== want) h.show = want;
    }
  }

  // --- Drive propagation from the clock -------------------------------------
  // Decoupled from render: cap to ~25 Hz, skip while paused, render at 60 fps.
  let busy = false;
  let pending: Date | null = null;
  let lastSimMs = NaN;
  let lastPropMs = 0;
  const PROP_INTERVAL_MS = 40;

  async function update(time: Date): Promise<void> {
    busy = true;
    lastSimMs = time.getTime();
    const tStart = performance.now();
    const positions = await pool.tick(time);
    applyPositions(positions);
    if (import.meta.env.DEV) {
      (globalThis as unknown as { __tickMs?: number }).__tickMs = Math.round(
        performance.now() - tStart,
      );
    }
    busy = false;
    if (pending) {
      const next = pending;
      pending = null;
      void update(next);
    }
  }

  const start = Cesium.JulianDate.now();
  const stop = Cesium.JulianDate.addHours(start, 3, new Cesium.JulianDate());
  viewer.clock.startTime = start;
  viewer.clock.stopTime = stop;
  viewer.clock.currentTime = start.clone();
  viewer.clock.clockRange = Cesium.ClockRange.LOOP_STOP;
  viewer.clock.multiplier = 60;
  viewer.clock.shouldAnimate = true;
  if (viewer.timeline) viewer.timeline.zoomTo(start, stop);

  viewer.clock.onTick.addEventListener((clock) => {
    const time = Cesium.JulianDate.toDate(clock.currentTime);
    const simMs = time.getTime();
    if (busy) {
      pending = time;
      return;
    }
    if (simMs === lastSimMs) return; // paused / no advance
    if (performance.now() - lastPropMs < PROP_INTERVAL_MS) return; // throttle
    lastPropMs = performance.now();
    void update(time);
  });

  await update(Cesium.JulianDate.toDate(start));

  // Phase 10.2: one-off velocity sample feeds the kinetic collision-rate model.
  // Runs after the first position tick so it doesn't delay the globe appearing.
  void pool
    .sampleVelocities(Cesium.JulianDate.toDate(start))
    .then(async (vel) => {
      risk.setKinetic(vel);
      // Phase 11.1: opt-in accuracy validation suite (?validate).
      if (new URLSearchParams(location.search).has('validate')) {
        const { runValidation, buildValidationReport } = await import('./validation');
        const prog = document.createElement('div');
        prog.id = 'validation-progress';
        prog.textContent = 'Validating…';
        document.body.appendChild(prog);
        try {
          const report = await runValidation(catalog, vel, (stage, f) => {
            prog.textContent = `Validating — ${stage} ${Math.round(f * 100)}%`;
          });
          prog.remove();
          document.body.appendChild(buildValidationReport(report));
          console.log('[validation]', report);
        } catch (e) {
          prog.textContent = 'Validation failed — see console.';
          console.error(e);
        }
      }
    })
    .catch(console.error);

  // ISS accuracy check vs. a live tracker (external API) — opt-in via
  // ?validate-iss. Confirmed PASS on 2026-06-24 (Δlat 0.020°, Δlon 0.016°).
  if (new URLSearchParams(location.search).has('validate-iss')) {
    const stations = await loadTleFile('/data/stations.txt');
    const issTle = stations.find((r) => r.line1.slice(2, 7).trim() === String(ISS_NORAD));
    if (issTle) await validateIss(issTle, new Date());
  }
}

init().catch(console.error);
