// Build a REDISTRIBUTABLE catalog from CelesTrak (free, public, attribution
// required) and save it as a committable static file for public deployments:
//
//   node scripts/fetch-catalog-celestrak.js   ->   public/data/catalog.public.json
//
// Unlike scripts/fetch-catalog.js (Space-Track, gitignored per ToS), CelesTrak
// data may be redistributed, so this file IS committed and the app falls back
// to it when the local Space-Track catalog.json is absent (e.g. on Vercel).
//
// Elements come from CelesTrak GP (OMM JSON, for satellite.js json2satrec);
// object type / country / launch / operational status / apogee / perigee /
// period come from the CelesTrak SATCAT, joined on NORAD id. Data: CelesTrak
// (https://celestrak.org). Be gentle — fetch once.

import { writeFileSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = join(__dirname, '..', 'public', 'data');
const OUT = join(OUT_DIR, 'catalog.public.json');

const GP = 'https://celestrak.org/NORAD/elements/gp.php';
const SATCAT_URL = 'https://celestrak.org/pub/satcat.csv';
const UA = { 'User-Agent': 'SpaceDebWeb/1.0 (educational; github.com/jstwael/AerosDebrisModel)' };

// Broad free CelesTrak GP groups that together approximate the catalog. Active
// payloads dominate; the four named debris clouds add the highlighted events.
// Overlaps are de-duplicated by NORAD id.
const GROUPS = [
  'active', 'analyst', 'last-30-days', 'stations', 'visual', 'geo',
  'cosmos-1408-debris', 'fengyun-1c-debris', 'iridium-33-debris', 'cosmos-2251-debris',
];

// OMM element fields satellite.js json2satrec needs (CelesTrak GP carries them).
const KEEP_OMM = [
  'OBJECT_NAME', 'NORAD_CAT_ID', 'OBJECT_ID', 'EPOCH', 'MEAN_MOTION', 'ECCENTRICITY',
  'INCLINATION', 'RA_OF_ASC_NODE', 'ARG_OF_PERICENTER', 'MEAN_ANOMALY', 'EPHEMERIS_TYPE',
  'CLASSIFICATION_TYPE', 'ELEMENT_SET_NO', 'REV_AT_EPOCH', 'BSTAR', 'MEAN_MOTION_DOT', 'MEAN_MOTION_DDOT',
];

// SATCAT OBJECT_TYPE abbreviations -> the full strings catalog.ts expects.
const TYPE_MAP = { PAY: 'PAYLOAD', 'R/B': 'ROCKET BODY', DEB: 'DEBRIS', UNK: 'UNKNOWN' };

/** Parse one CSV line, honoring double-quoted fields (object names have commas). */
function parseCsvLine(line) {
  const out = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; } else q = false;
      } else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

async function fetchSatcat() {
  const res = await fetch(SATCAT_URL, { headers: UA });
  if (!res.ok) throw new Error(`SATCAT fetch failed: HTTP ${res.status}`);
  const lines = (await res.text()).split(/\r?\n/);
  const h = parseCsvLine(lines[0]);
  const col = (name) => h.indexOf(name);
  const iN = col('NORAD_CAT_ID'), iT = col('OBJECT_TYPE'), iO = col('OPS_STATUS_CODE');
  const iOwn = col('OWNER'), iL = col('LAUNCH_DATE'), iP = col('PERIOD'), iA = col('APOGEE'), iPe = col('PERIGEE');
  const map = new Map();
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i]) continue;
    const f = parseCsvLine(lines[i]);
    const n = f[iN];
    if (!/^\d+$/.test(n || '')) continue;
    map.set(n, {
      type: f[iT], ops: (f[iO] || '').trim(), owner: f[iOwn],
      launch: f[iL], period: f[iP], apogee: f[iA], perigee: f[iPe],
    });
  }
  return map;
}

async function fetchGroup(g) {
  const res = await fetch(`${GP}?GROUP=${g}&FORMAT=json`, { headers: UA });
  if (!res.ok) throw new Error(`${g}: HTTP ${res.status}`);
  const text = await res.text();
  if (text.trim().startsWith('No GP data')) { console.warn(`  ${g}: no data (skipped)`); return []; }
  try { return JSON.parse(text); } catch { console.warn(`  ${g}: non-JSON response (skipped)`); return []; }
}

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : undefined; };

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });

  console.log('Fetching CelesTrak SATCAT...');
  const satcat = await fetchSatcat();
  console.log(`  SATCAT rows: ${satcat.size}`);

  const byNorad = new Map(); // de-dupe elements across groups
  for (const g of GROUPS) {
    console.log(`Fetching GP group: ${g}`);
    const recs = await fetchGroup(g);
    console.log(`  ${recs.length} objects`);
    for (const o of recs) {
      const n = String(o.NORAD_CAT_ID);
      if (!byNorad.has(n)) byNorad.set(n, o);
    }
    await new Promise((r) => setTimeout(r, 1000)); // be gentle on CelesTrak
  }

  const catalog = [];
  for (const [n, o] of byNorad) {
    const t = {};
    for (const k of KEEP_OMM) t[k] = o[k];
    const s = satcat.get(n);
    t.OBJECT_TYPE = s ? (TYPE_MAP[s.type] ?? 'UNKNOWN') : 'UNKNOWN';
    t.COUNTRY_CODE = (s && s.owner) || 'TBD';
    t.LAUNCH_DATE = (s && s.launch) || null;
    // Omit (rather than null) when missing so altitudeKm/classifyRegime fall
    // back to mean motion instead of reading 0.
    const apo = s && num(s.apogee);
    const per = s && num(s.perigee);
    const period = s && num(s.period);
    if (apo !== undefined) t.APOAPSIS = apo;
    if (per !== undefined) t.PERIAPSIS = per;
    if (period !== undefined) t.PERIOD = period;
    t.OPS_STATUS = (s && s.ops) || '';
    catalog.push(t);
  }

  writeFileSync(OUT, JSON.stringify(catalog), 'utf8');
  const byType = {};
  for (const o of catalog) byType[o.OBJECT_TYPE] = 1 + (byType[o.OBJECT_TYPE] || 0);
  console.log(`\nSaved ${catalog.length} objects -> ${OUT}`);
  console.log('By type:', byType);
  console.log('Data: CelesTrak (https://celestrak.org) — redistributable with attribution.');
}

main().catch((err) => { console.error(err.message); process.exit(1); });
