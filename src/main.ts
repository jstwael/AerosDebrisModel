import * as Cesium from 'cesium';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import './style.css';
import { loadTleFile } from './tle-parser';
import type { TleRecord } from './tle-parser';
import { Propagator } from './propagator';
import { validateIss } from './validate-iss';
import { CLOUDS, ISS_CATALOG } from './clouds';
import { buildLegend } from './legend';
import { buildHistogramPanel } from './histogram';
import { showInfoCard } from './info-card';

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
    timeline: true,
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

  // Cesium's built-in render loop runs on requestAnimationFrame, which browsers
  // throttle to ~0 fps whenever the page reports `document.hidden`. Some
  // embedded preview panes report the page as hidden even while it's visible on
  // screen — leaving the globe black. Keep Cesium's loop for the smooth visible
  // case, but add a low-rate timer fallback that paints while hidden. setTimeout
  // (unlike rAF) keeps firing in the background, so the globe always shows.
  const FALLBACK_RENDER_MS = 200;
  setInterval(() => {
    if (document.hidden) {
      viewer.resize();
      viewer.render();
    }
  }, FALLBACK_RENDER_MS);

  // Dev-only: expose the viewer for debugging / manual frame capture.
  if (import.meta.env.DEV) {
    (globalThis as unknown as { viewer: Cesium.Viewer }).viewer = viewer;
  }

  const propagator = new Propagator();

  // Build a single flat list of every satellite so the worker's position array
  // (in init order) lines up with our render handles by index. Debris points
  // get a PointPrimitive handle; the ISS is handled separately (index only).
  const allRecords: TleRecord[] = [];
  const debrisRecords: TleRecord[] = []; // clouds only (no ISS), for the histogram
  const handles: (Cesium.PointPrimitive | null)[] = [];
  const counts: Record<string, number> = {};
  const collections: Record<string, Cesium.PointPrimitiveCollection> = {};

  // Each cloud is its own color-coded PointPrimitiveCollection (one draw call
  // per cloud; separate collections set up per-layer toggling later). Points
  // start hidden at the origin and get their real position on the first tick.
  for (const cloud of CLOUDS) {
    const records = await loadTleFile(cloud.file);
    const collection = viewer.scene.primitives.add(
      new Cesium.PointPrimitiveCollection(),
    );
    const color = Cesium.Color.fromCssColorString(cloud.color);
    for (const rec of records) {
      const pp = collection.add({
        position: Cesium.Cartesian3.ZERO,
        color,
        pixelSize: 5,
        outlineColor: Cesium.Color.BLACK.withAlpha(0.6),
        outlineWidth: 1,
        show: false,
      });
      allRecords.push(rec);
      debrisRecords.push(rec);
      handles.push(pp);
    }
    collections[cloud.id] = collection;
    counts[cloud.id] = records.length;
  }

  // ISS as a single recognizable reference object: a white, labeled entity
  // whose position follows a mutable Cartesian3 via a CallbackProperty.
  const stations = await loadTleFile('/data/stations.txt');
  const issTle = stations.find((r) => r.line1.slice(2, 7).trim() === ISS_CATALOG);
  let issIndex = -1;
  let issPosition = Cesium.Cartesian3.fromDegrees(0, 0, 420_000);
  let issEntity: Cesium.Entity | null = null;
  if (issTle) {
    issIndex = allRecords.length;
    allRecords.push(issTle);
    handles.push(null); // rendered as an entity, not a point primitive
    issEntity = viewer.entities.add({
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
  } else {
    console.error(`ISS (${ISS_CATALOG}) not found in stations.txt`);
  }

  buildLegend(counts, {
    onToggle: (id, visible) => {
      const c = collections[id];
      if (c) c.show = visible;
    },
    onToggleIss: (visible) => {
      if (issEntity) issEntity.show = visible;
    },
    onInfo: (id) => showInfoCard(id, counts[id] ?? 0),
  });
  buildHistogramPanel(debrisRecords);

  // Hand all satellites to the worker once; it caches the satrecs.
  await propagator.init(allRecords);

  // Apply a flat [lon,lat,alt]×N position array to the render handles.
  function applyPositions(positions: Float64Array): void {
    for (let i = 0; i < handles.length; i++) {
      const lon = positions[i * 3];
      const lat = positions[i * 3 + 1];
      const altKm = positions[i * 3 + 2];
      const handle = handles[i];

      if (Number.isNaN(lon)) {
        if (handle) handle.show = false; // decayed / failed this instant
        continue;
      }

      const cart = Cesium.Cartesian3.fromRadians(lon, lat, altKm * 1000);
      if (i === issIndex) {
        issPosition = cart;
      } else if (handle) {
        handle.position = cart;
        handle.show = true;
      }
    }
  }

  // Drive propagation from Cesium's clock. Keep at most one tick in flight and
  // coalesce: if ticks arrive while the worker is busy, remember only the
  // latest so we never build a backlog.
  let busy = false;
  let pending: Date | null = null;
  let lastSimMs = NaN; // sim time we last propagated — skip if unchanged (paused)
  let lastPropMs = 0; // real-time clock of last propagation — for throttling
  // Cap propagation to ~25 Hz; the globe still renders at 60 fps in between.
  // Decoupling propagation from render rate is what keeps the cost flat as the
  // object count grows.
  const PROP_INTERVAL_MS = 40;

  async function update(time: Date): Promise<void> {
    busy = true;
    lastSimMs = time.getTime();
    const t0 = performance.now();
    const positions = await propagator.tick(time);
    applyPositions(positions);
    if (import.meta.env.DEV) {
      (globalThis as unknown as { __tickMs?: number }).__tickMs =
        Math.round(performance.now() - t0);
    }
    busy = false;
    if (pending) {
      const next = pending;
      pending = null;
      void update(next);
    }
  }

  // Configure the clock: start now, loop over a 3-hour window, 60× real time so
  // low-Earth orbits (~90 min period) sweep round in ~1.5 minutes.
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
      pending = time; // worker mid-flight: remember the latest target
      return;
    }
    // Clock paused or hasn't advanced since the last propagation → nothing to do.
    if (simMs === lastSimMs) return;
    // Throttle: don't propagate more often than PROP_INTERVAL_MS of real time.
    if (performance.now() - lastPropMs < PROP_INTERVAL_MS) return;

    lastPropMs = performance.now();
    void update(time);
  });

  // Paint an initial frame immediately so nothing flashes at the origin.
  await update(Cesium.JulianDate.toDate(start));

  // ISS accuracy check vs. a live tracker (external API) — opt-in via
  // ?validate-iss. Confirmed PASS on 2026-06-24 (Δlat 0.020°, Δlon 0.016°).
  if (issTle && new URLSearchParams(location.search).has('validate-iss')) {
    await validateIss(issTle, new Date());
  }
}

init().catch(console.error);
