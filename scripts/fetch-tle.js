// Pull fresh TLE data from CelesTrak and save as static files. Run manually:
//   node scripts/fetch-tle.js
// Also runs automatically as a `prebuild` step before every `npm run build`
// (see package.json), so a Vercel deploy always ships a fresh ISS TLE — the
// ISS gets reboost burns SGP4 can't predict, so a stale element set for it
// specifically drifts fast (this is what `?validate-iss` checks).
//
// Fail-soft by design: a CelesTrak hiccup during a build should not block the
// whole deploy. Each group is fetched independently; on failure we warn and
// keep whatever is already committed on disk, and the script exits 0.

import { writeFileSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = join(__dirname, '..', 'public', 'data');

const GROUPS = [
  'cosmos-1408-debris',
  'fengyun-1c-debris',
  'iridium-33-debris',
  'cosmos-2251-debris',
  'stations',
];

mkdirSync(OUT_DIR, { recursive: true });

let failures = 0;

for (const group of GROUPS) {
  const url = `https://celestrak.org/NORAD/elements/gp.php?GROUP=${group}&FORMAT=TLE`;
  console.log(`Fetching ${group}...`);
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'space-debris-visualizer/1.0 (educational)' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    if (text.trim() === 'No GP data found.') throw new Error('bad group slug');
    const outPath = join(OUT_DIR, `${group}.txt`);
    writeFileSync(outPath, text, 'utf8');
    const lineCount = text.trim().split('\n').length;
    console.log(`  -> ${outPath} (${lineCount} lines, ~${Math.round(lineCount / 3)} objects)`);
  } catch (err) {
    failures++;
    console.warn(`  ! ${group} fetch failed (${err.message}) — keeping existing file`);
  }
}

if (failures > 0) {
  console.warn(`Done, with ${failures} group(s) left stale (fetch failed).`);
} else {
  console.log('Done.');
}
