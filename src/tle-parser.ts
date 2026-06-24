export interface TleRecord {
  name: string;
  line1: string;
  line2: string;
}

/**
 * Parse a raw TLE text file (3-line groups: name / line1 / line2).
 * Silently skips malformed groups rather than throwing.
 */
export function parseTleText(raw: string): TleRecord[] {
  const lines = raw
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const records: TleRecord[] = [];
  for (let i = 0; i + 2 < lines.length; i += 3) {
    const name = lines[i];
    const line1 = lines[i + 1];
    const line2 = lines[i + 2];
    // TLE line 1 starts with '1 ', line 2 with '2 '
    if (line1.startsWith('1 ') && line2.startsWith('2 ')) {
      records.push({ name, line1, line2 });
    }
  }
  return records;
}

/** Fetch a static TLE file from public/data/ and parse it. */
export async function loadTleFile(path: string): Promise<TleRecord[]> {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`Failed to load TLE file: ${path} (${res.status})`);
  const text = await res.text();
  return parseTleText(text);
}
