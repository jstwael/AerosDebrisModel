import { CLOUDS } from './clouds';

export type ObjectType =
  | 'active-payload'
  | 'inactive-payload'
  | 'rocket-body'
  | 'debris'
  | 'unknown';
export type OrbitRegime = 'LEO' | 'MEO' | 'GEO' | 'HEO';

// Color scheme (deliberately no blue): a warm "functional → junk" gradient.
/** Display label + point/legend color per object type. */
export const TYPE_STYLE: Record<ObjectType, { label: string; color: string }> = {
  'active-payload': { label: 'Active payloads', color: '#2fd968' },
  'inactive-payload': { label: 'Inactive payloads', color: '#f2c14e' },
  'rocket-body': { label: 'Rocket bodies', color: '#ef8e3a' },
  debris: { label: 'Debris', color: '#ff5d5d' },
  unknown: { label: 'Unknown', color: '#9aa3af' },
};

export const OBJECT_TYPES: ObjectType[] = [
  'active-payload',
  'inactive-payload',
  'rocket-body',
  'debris',
  'unknown',
];

// Nominal characteristic *radii* (km) per object type — illustrative only (real
// sizes would come from SATCAT RCS). Used for the collision cross-section
// (kinetic rate, Phase 10.2) and the hard-body radius (Pc, Phase 11.5). Debris
// ~10 cm … rocket body ~3 m.
export const NOMINAL_RADIUS_KM: Record<ObjectType, number> = {
  'active-payload': 0.0015, // ~1.5 m
  'inactive-payload': 0.0015,
  'rocket-body': 0.003, // ~3 m
  debris: 0.0001, // ~10 cm
  unknown: 0.0005, // ~50 cm
};

// CelesTrak SATCAT OPS_STATUS_CODEs that count as operational ("active").
const ACTIVE_OPS = new Set(['+', 'P', 'B', 'S', 'X']);

/**
 * Raw OMM record as returned by Space-Track's `gp` class (numeric fields may
 * arrive as strings). These are the fields satellite.js's `json2satrec` reads,
 * plus the metadata we use for filters and charts.
 */
export interface OmmRecord {
  OBJECT_NAME: string;
  NORAD_CAT_ID: number | string;
  OBJECT_ID: string;
  EPOCH: string;
  MEAN_MOTION: number | string;
  ECCENTRICITY: number | string;
  INCLINATION: number | string;
  RA_OF_ASC_NODE: number | string;
  ARG_OF_PERICENTER: number | string;
  MEAN_ANOMALY: number | string;
  EPHEMERIS_TYPE: number | string;
  CLASSIFICATION_TYPE: string;
  ELEMENT_SET_NO: number | string;
  REV_AT_EPOCH: number | string;
  BSTAR: number | string;
  MEAN_MOTION_DOT: number | string;
  MEAN_MOTION_DDOT: number | string;
  OBJECT_TYPE: string;
  COUNTRY_CODE: string;
  LAUNCH_DATE: string | null;
  APOAPSIS: number | string | null;
  PERIAPSIS: number | string | null;
  PERIOD: number | string | null;
  /** CelesTrak SATCAT operational status code (joined at fetch time). */
  OPS_STATUS: string;
}

/** A catalog object: the raw OMM (for propagation) plus derived metadata. */
export interface CatalogObject {
  omm: OmmRecord;
  noradId: number;
  name: string;
  type: ObjectType;
  regime: OrbitRegime;
  country: string;
  launchYear: number | null;
  /** id of a named debris event (see CLOUDS) this object belongs to, or null. */
  eventId: string | null;
}

const MU = 398600.4418; // km^3 / s^2
const RE = 6378.137; // km

/** Object type, splitting payloads into active vs. inactive by SATCAT status. */
function normalizeType(omm: OmmRecord): ObjectType {
  switch (omm.OBJECT_TYPE) {
    case 'PAYLOAD':
      return ACTIVE_OPS.has(omm.OPS_STATUS) ? 'active-payload' : 'inactive-payload';
    case 'ROCKET BODY':
      return 'rocket-body';
    case 'DEBRIS':
      return 'debris';
    default:
      return 'unknown';
  }
}

/** Mean orbital altitude (km) from mean motion — fallback when apo/peri absent. */
function meanAltFromMeanMotion(revPerDay: number): number {
  const n = (revPerDay * 2 * Math.PI) / 86400; // rad/s
  const a = Math.cbrt(MU / (n * n));
  return a - RE;
}

/** Representative orbital altitude (km): mean of apo/peri, else from mean motion. */
export function altitudeKm(omm: OmmRecord): number {
  const apo = Number(omm.APOAPSIS);
  const peri = Number(omm.PERIAPSIS);
  if (Number.isFinite(apo) && Number.isFinite(peri)) return (apo + peri) / 2;
  return meanAltFromMeanMotion(Number(omm.MEAN_MOTION));
}

/** Classify orbit regime from apogee/perigee altitude (km) and period (min). */
export function classifyRegime(omm: OmmRecord): OrbitRegime {
  const apo = Number(omm.APOAPSIS);
  const peri = Number(omm.PERIAPSIS);
  const period = Number(omm.PERIOD);

  if (Number.isFinite(apo) && Number.isFinite(peri)) {
    if (apo - peri > 5000) return 'HEO'; // highly elliptical (e.g. Molniya)
    const mean = (apo + peri) / 2;
    if (mean >= 30000 && Number.isFinite(period) && period >= 1400 && period <= 1500) {
      return 'GEO';
    }
    if (mean < 2000) return 'LEO';
    if (mean < 35000) return 'MEO';
    return 'GEO';
  }

  const alt = meanAltFromMeanMotion(Number(omm.MEAN_MOTION));
  if (!Number.isFinite(alt) || alt < 2000) return 'LEO';
  if (alt < 35000) return 'MEO';
  return 'GEO';
}

function launchYearOf(date: string | null): number | null {
  if (!date) return null;
  const y = parseInt(date.slice(0, 4), 10);
  return Number.isFinite(y) ? y : null;
}

function eventIdOf(objectId: string): string | null {
  for (const c of CLOUDS) {
    if (objectId && objectId.startsWith(c.intlDesPrefix)) return c.id;
  }
  return null;
}

export function toCatalogObject(omm: OmmRecord): CatalogObject {
  return {
    omm,
    noradId: Number(omm.NORAD_CAT_ID),
    name: omm.OBJECT_NAME,
    type: normalizeType(omm),
    regime: classifyRegime(omm),
    country: omm.COUNTRY_CODE ?? 'TBD',
    launchYear: launchYearOf(omm.LAUNCH_DATE),
    eventId: eventIdOf(omm.OBJECT_ID),
  };
}

/** Fetch a path only if it returns real JSON (guards against a host's SPA
 *  fallback serving index.html with a 200 for a missing file). */
async function tryFetchCatalog(path: string): Promise<OmmRecord[] | null> {
  try {
    const res = await fetch(path);
    if (!res.ok) return null;
    if (!(res.headers.get('content-type') ?? '').includes('json')) return null;
    return (await res.json()) as OmmRecord[];
  } catch {
    return null;
  }
}

/**
 * Fetch and parse the full catalog. Prefers the local (gitignored, Space-Track)
 * `catalog.json`; falls back to the committed, redistributable CelesTrak set
 * (`catalog.public.json`, built by scripts/fetch-catalog-celestrak.js) when the
 * former is absent — e.g. on a public deploy that builds from the repo.
 */
export async function loadCatalog(
  path = '/data/catalog.json',
): Promise<CatalogObject[]> {
  let raw = await tryFetchCatalog(path);
  if (!raw && path === '/data/catalog.json') {
    raw = await tryFetchCatalog('/data/catalog.public.json');
  }
  if (!raw) throw new Error(`Failed to load catalog (no catalog.json or catalog.public.json)`);
  return raw.map(toCatalogObject);
}
