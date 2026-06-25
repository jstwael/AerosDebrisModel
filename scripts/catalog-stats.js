// Sanity-check the derived metadata against the real catalog (Phase 8.1).
// Mirrors the classification logic in src/catalog.ts. Run: node scripts/catalog-stats.js

import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const cat = JSON.parse(
  readFileSync(join(__dirname, '..', 'public', 'data', 'catalog.json'), 'utf8'),
);

const MU = 398600.4418, RE = 6378.137;
const EVENTS = { 'fengyun-1c': '1999-025', 'cosmos-2251': '1993-036', 'iridium-33': '1997-051', 'cosmos-1408': '1982-092' };

function regime(o) {
  const apo = Number(o.APOAPSIS), peri = Number(o.PERIAPSIS), period = Number(o.PERIOD);
  if (Number.isFinite(apo) && Number.isFinite(peri)) {
    if (apo - peri > 5000) return 'HEO';
    const mean = (apo + peri) / 2;
    if (mean >= 30000 && period >= 1400 && period <= 1500) return 'GEO';
    if (mean < 2000) return 'LEO';
    if (mean < 35000) return 'MEO';
    return 'GEO';
  }
  const n = (Number(o.MEAN_MOTION) * 2 * Math.PI) / 86400;
  const alt = Math.cbrt(MU / (n * n)) - RE;
  if (!Number.isFinite(alt) || alt < 2000) return 'LEO';
  if (alt < 35000) return 'MEO';
  return 'GEO';
}

const byType = {}, byRegime = {}, byEvent = {};
let minYear = 9999, maxYear = 0, noLaunch = 0;
for (const o of cat) {
  byType[o.OBJECT_TYPE] = 1 + (byType[o.OBJECT_TYPE] || 0);
  const r = regime(o); byRegime[r] = 1 + (byRegime[r] || 0);
  for (const [id, pfx] of Object.entries(EVENTS)) {
    if (o.OBJECT_ID?.startsWith(pfx)) byEvent[id] = 1 + (byEvent[id] || 0);
  }
  const y = o.LAUNCH_DATE ? parseInt(o.LAUNCH_DATE.slice(0, 4), 10) : NaN;
  if (Number.isFinite(y)) { minYear = Math.min(minYear, y); maxYear = Math.max(maxYear, y); } else noLaunch++;
}

console.log(`Total: ${cat.length}`);
console.log('By type:  ', byType);
console.log('By regime:', byRegime);
console.log('Named events:', byEvent);
console.log(`Launch years: ${minYear}–${maxYear} (${noLaunch} without a date)`);
console.log(`Distinct countries: ${new Set(cat.map((o) => o.COUNTRY_CODE)).size}`);
