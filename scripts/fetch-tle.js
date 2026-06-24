// Run once to pull TLE data from CelesTrak and save as static files.
// Usage: node scripts/fetch-tle.js
// Do NOT run this from the browser or on every page load.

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

for (const group of GROUPS) {
  const url = `https://celestrak.org/NORAD/elements/gp.php?GROUP=${group}&FORMAT=TLE`;
  console.log(`Fetching ${group}...`);
  const res = await fetch(url, { headers: { 'User-Agent': 'space-debris-visualizer/1.0 (educational)' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${group}`);
  const text = await res.text();
  if (text.trim() === 'No GP data found.') throw new Error(`Bad group slug: ${group}`);
  const outPath = join(OUT_DIR, `${group}.txt`);
  writeFileSync(outPath, text, 'utf8');
  const lineCount = text.trim().split('\n').length;
  console.log(`  -> ${outPath} (${lineCount} lines, ~${Math.round(lineCount / 3)} objects)`);
}

console.log('Done.');
