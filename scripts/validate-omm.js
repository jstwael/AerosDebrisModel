// Validate the OMM/JSON propagation path (Phase 8.1):
//   1. json2satrec on the ISS OMM record  -> propagate -> lat/lon/alt
//   2. compare against the known-good TLE path (stations.txt)
// They should agree to a tiny fraction of a degree. Run: node scripts/validate-omm.js

import * as satellite from 'satellite.js';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA = join(__dirname, '..', 'public', 'data');
const RAD2DEG = 180 / Math.PI;

function geodetic(satrec, date) {
  const pv = satellite.propagate(satrec, date);
  if (!pv || !pv.position) return null;
  const gmst = satellite.gstime(date);
  const geo = satellite.eciToGeodetic(pv.position, gmst);
  let lon = geo.longitude * RAD2DEG;
  while (lon > 180) lon -= 360;
  while (lon < -180) lon += 360;
  return { lat: geo.latitude * RAD2DEG, lon, altKm: geo.height };
}

const now = new Date();

// --- OMM path ---
const cat = JSON.parse(readFileSync(join(DATA, 'catalog.json'), 'utf8'));
const issOmm = cat.find((o) => Number(o.NORAD_CAT_ID) === 25544);
if (!issOmm) throw new Error('ISS (25544) not found in catalog.json');
const ommSat = satellite.json2satrec(issOmm);
const omm = geodetic(ommSat, now);
console.log('ISS via OMM/json2satrec:', omm);

// --- TLE path (reference) ---
const tleText = readFileSync(join(DATA, 'stations.txt'), 'utf8');
const lines = tleText.split('\n').map((l) => l.trim());
let tle = null;
for (let i = 0; i + 2 < lines.length; i += 3) {
  if (lines[i + 1].slice(2, 7).trim() === '25544') {
    tle = satellite.twoline2satrec(lines[i + 1], lines[i + 2]);
    break;
  }
}
const tleGeo = tle ? geodetic(tle, now) : null;
console.log('ISS via TLE/twoline2satrec:', tleGeo);

if (omm && tleGeo) {
  const dLat = Math.abs(omm.lat - tleGeo.lat);
  let dLon = Math.abs(omm.lon - tleGeo.lon);
  if (dLon > 180) dLon = 360 - dLon;
  const dAlt = Math.abs(omm.altKm - tleGeo.altKm);
  const pass = dLat < 0.1 && dLon < 0.1;
  console.log(
    `OMM vs TLE: Δlat ${dLat.toFixed(4)}°, Δlon ${dLon.toFixed(4)}°, Δalt ${dAlt.toFixed(2)} km -> ${pass ? 'PASS' : 'FAIL'}`,
  );
  process.exit(pass ? 0 : 1);
}
