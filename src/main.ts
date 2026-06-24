import * as Cesium from 'cesium';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import './style.css';
import { loadTleFile } from './tle-parser';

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
  });

  viewer.camera.setView({
    destination: Cesium.Cartesian3.fromDegrees(0.0, 20.0, 25_000_000),
  });

  // Phase 2: load + parse Cosmos 1408 TLE data
  const cosmos1408 = await loadTleFile('/data/cosmos-1408-debris.txt');
  console.log(`Cosmos 1408: ${cosmos1408.length} tracked objects`);
  console.table(cosmos1408.map((r) => ({ name: r.name, catNum: r.line1.slice(2, 7).trim() })));
}

init().catch(console.error);
