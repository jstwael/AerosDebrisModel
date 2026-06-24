import * as Cesium from 'cesium';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import './style.css';
import { loadTleFile } from './tle-parser';
import { Propagator } from './propagator';
import { validateIss } from './validate-iss';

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

  // Render Cosmos 1408 debris as a static snapshot at the current time.
  // PointPrimitiveCollection (one draw call for all points), not one entity each.
  const cosmos1408 = await loadTleFile('/data/cosmos-1408-debris.txt');
  const cosmosPoints = await propagator.propagate(cosmos1408, now);
  const points = viewer.scene.primitives.add(new Cesium.PointPrimitiveCollection());
  for (const p of cosmosPoints) {
    points.add({
      position: Cesium.Cartesian3.fromRadians(p.lonRad, p.latRad, p.altKm * 1000),
      color: Cesium.Color.ORANGE,
      pixelSize: 8,
      outlineColor: Cesium.Color.BLACK,
      outlineWidth: 1,
    });
  }
  console.log(`Rendered ${cosmosPoints.length} Cosmos 1408 objects`);

  // ISS (25544) accuracy check. The live-tracker comparison hits an external
  // API, so it's opt-in via `?validate-iss` rather than firing on every load.
  // Confirmed PASS on 2026-06-24 (Δlat 0.020°, Δlon 0.016°).
  if (new URLSearchParams(location.search).has('validate-iss')) {
    const stations = await loadTleFile('/data/stations.txt');
    const iss = stations.find((r) => r.line1.slice(2, 7).trim() === '25544');
    if (iss) {
      await validateIss(propagator, iss, now);
    } else {
      console.error('ISS (25544) not found in stations.txt');
    }
  }
}

init().catch(console.error);
