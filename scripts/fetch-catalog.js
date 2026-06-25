// Fetch the FULL on-orbit catalog from Space-Track (elements + metadata) and
// save it as a local, gitignored static file. Run once (re-run to refresh):
//
//   node scripts/fetch-catalog.js
//
// Credentials (Space-Track ToS: do NOT commit data or credentials, do NOT
// share publicly) are read from, in order:
//   1. env vars  SPACETRACK_IDENTITY / SPACETRACK_PASSWORD
//   2. scripts/spacetrack.local.json  ->  { "identity": "...", "password": "..." }
//
// Space-Track's `gp` class returns OMM elements (for satellite.js json2satrec)
// PLUS OBJECT_TYPE / COUNTRY_CODE / LAUNCH_DATE, so one query gives us
// everything the app needs. Be gentle: this hits Space-Track once per run.

import { writeFileSync, readFileSync, mkdirSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = join(__dirname, '..', 'public', 'data');

const BASE = 'https://www.space-track.org';
const LOGIN_URL = `${BASE}/ajaxauth/login`;
// On-orbit objects (no decay date) with a recent element set, full catalog.
const QUERY_URL =
  `${BASE}/basicspacedata/query/class/gp/decay_date/null-val/` +
  `epoch/%3Enow-30/orderby/norad_cat_id/format/json`;

// Keep only the fields json2satrec needs + the metadata for filters/charts.
const KEEP = [
  // --- OMM element fields (required by satellite.js json2satrec) ---
  'OBJECT_NAME', 'NORAD_CAT_ID', 'OBJECT_ID', 'EPOCH', 'MEAN_MOTION',
  'ECCENTRICITY', 'INCLINATION', 'RA_OF_ASC_NODE', 'ARG_OF_PERICENTER',
  'MEAN_ANOMALY', 'EPHEMERIS_TYPE', 'CLASSIFICATION_TYPE', 'ELEMENT_SET_NO',
  'REV_AT_EPOCH', 'BSTAR', 'MEAN_MOTION_DOT', 'MEAN_MOTION_DDOT',
  // --- metadata for filters / charts ---
  'OBJECT_TYPE', 'COUNTRY_CODE', 'LAUNCH_DATE', 'APOAPSIS', 'PERIAPSIS', 'PERIOD',
];

function getCredentials() {
  let identity = process.env.SPACETRACK_IDENTITY;
  let password = process.env.SPACETRACK_PASSWORD;
  const file = join(__dirname, 'spacetrack.local.json');
  if ((!identity || !password) && existsSync(file)) {
    const j = JSON.parse(readFileSync(file, 'utf8'));
    identity = identity || j.identity;
    password = password || j.password;
  }
  if (!identity || !password) {
    throw new Error(
      'Missing Space-Track credentials. Set SPACETRACK_IDENTITY / ' +
        'SPACETRACK_PASSWORD env vars, or create scripts/spacetrack.local.json ' +
        'with { "identity": "...", "password": "..." }.',
    );
  }
  return { identity, password };
}

// CelesTrak SATCAT is free + redistributable; it carries OPS_STATUS_CODE, which
// Space-Track's gp class does not. We use it only to split payloads into
// active vs. inactive. Returns a map NORAD_CAT_ID -> OPS_STATUS_CODE.
async function fetchOpsStatus() {
  const res = await fetch('https://celestrak.org/pub/satcat.csv');
  if (!res.ok) throw new Error(`SATCAT fetch failed: HTTP ${res.status}`);
  const text = await res.text();
  const lines = text.split('\n');
  const header = lines[0].split(',');
  const iNorad = header.indexOf('NORAD_CAT_ID');
  const iOps = header.indexOf('OPS_STATUS_CODE');
  const map = {};
  for (let i = 1; i < lines.length; i++) {
    const f = lines[i].split(',');
    const norad = f[iNorad];
    if (norad && /^\d+$/.test(norad)) map[norad] = (f[iOps] || '').trim();
  }
  return map;
}

async function login(identity, password) {
  const body = new URLSearchParams({ identity, password });
  const res = await fetch(LOGIN_URL, { method: 'POST', body });
  if (!res.ok) throw new Error(`Login failed: HTTP ${res.status}`);
  const cookies = res.headers.getSetCookie?.() ?? [];
  const cookie = cookies.map((c) => c.split(';')[0]).join('; ');
  if (!cookie) throw new Error('Login succeeded but no session cookie returned.');
  return cookie;
}

async function main() {
  const { identity, password } = getCredentials();
  mkdirSync(OUT_DIR, { recursive: true });

  console.log('Logging in to Space-Track...');
  const cookie = await login(identity, password);

  console.log('Fetching full on-orbit catalog (this is a large response)...');
  const res = await fetch(QUERY_URL, { headers: { cookie } });
  if (!res.ok) throw new Error(`Catalog query failed: HTTP ${res.status}`);
  const raw = await res.json();
  console.log(`  received ${raw.length} objects`);

  console.log('Fetching CelesTrak SATCAT for operational status...');
  const opsStatus = await fetchOpsStatus();

  // Trim each record to the fields we actually use, plus OPS_STATUS (for the
  // active/inactive payload split) joined from the SATCAT by NORAD id.
  const catalog = raw.map((o) => {
    const t = {};
    for (const k of KEEP) t[k] = o[k];
    t.OPS_STATUS = opsStatus[String(o.NORAD_CAT_ID)] ?? '';
    return t;
  });

  const outPath = join(OUT_DIR, 'catalog.json');
  writeFileSync(outPath, JSON.stringify(catalog), 'utf8');

  // Quick breakdown so we can sanity-check the pull.
  const byType = {};
  for (const o of catalog) byType[o.OBJECT_TYPE] = 1 + (byType[o.OBJECT_TYPE] || 0);
  console.log(`Saved ${catalog.length} objects -> ${outPath}`);
  console.log('By type:', byType);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
