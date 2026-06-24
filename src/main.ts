import * as Cesium from 'cesium';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import './style.css';
import { loadTleFile } from './tle-parser';
import { Propagator } from './propagator';
import { validateIss } from './validate-iss';
import { CLOUDS, ISS_CATALOG } from './clouds';
import { buildLegend } from './legend';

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
    animation: false,
    timeline: false,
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
  const now = new Date();

  // Render each debris cloud as its own color-coded PointPrimitiveCollection
  // (one draw call per cloud; separate collections set up per-layer toggling).
  const counts: Record<string, number> = {};
  for (const cloud of CLOUDS) {
    const records = await loadTleFile(cloud.file);
    const positions = await propagator.propagate(records, now);
    const collection = viewer.scene.primitives.add(
      new Cesium.PointPrimitiveCollection(),
    );
    const color = Cesium.Color.fromCssColorString(cloud.color);
    for (const p of positions) {
      collection.add({
        position: Cesium.Cartesian3.fromRadians(p.lonRad, p.latRad, p.altKm * 1000),
        color,
        pixelSize: 5,
        outlineColor: Cesium.Color.BLACK.withAlpha(0.6),
        outlineWidth: 1,
      });
    }
    counts[cloud.id] = positions.length;
  }

  // ISS as a single recognizable reference object: a white, labeled point.
  const stations = await loadTleFile('/data/stations.txt');
  const issTle = stations.find((r) => r.line1.slice(2, 7).trim() === ISS_CATALOG);
  if (issTle) {
    const [iss] = await propagator.propagate([issTle], now);
    if (iss) {
      viewer.entities.add({
        name: 'ISS',
        position: Cesium.Cartesian3.fromRadians(iss.lonRad, iss.latRad, iss.altKm * 1000),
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
    }
  } else {
    console.error(`ISS (${ISS_CATALOG}) not found in stations.txt`);
  }

  buildLegend(counts);

  // ISS accuracy check vs. a live tracker (external API) — opt-in via
  // ?validate-iss. Confirmed PASS on 2026-06-24 (Δlat 0.020°, Δlon 0.016°).
  if (issTle && new URLSearchParams(location.search).has('validate-iss')) {
    await validateIss(propagator, issTle, now);
  }
}

init().catch(console.error);
