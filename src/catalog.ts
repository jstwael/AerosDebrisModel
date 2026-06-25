import { CLOUDS } from './clouds';

export type ObjectType = 'payload' | 'rocket-body' | 'debris' | 'unknown';
export type OrbitRegime = 'LEO' | 'MEO' | 'GEO' | 'HEO';

/** Display label + point/legend color per object type (default color scheme). */
export const TYPE_STYLE: Record<ObjectType, { label: string; color: string }> = {
  payload: { label: 'Payloads', color: '#4ea3ff' },
  'rocket-body': { label: 'Rocket bodies', color: '#f6b73c' },
  debris: { label: 'Debris', color: '#ff5d5d' },
  unknown: { label: 'Unknown', color: '#9aa3af' },
};

export const OBJECT_TYPES: ObjectType[] = [
  'payload',
  'rocket-body',
  'debris',
  'unknown',
];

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

const TYPE_MAP: Record<string, ObjectType> = {
  PAYLOAD: 'payload',
  'ROCKET BODY': 'rocket-body',
  DEBRIS: 'debris',
  UNKNOWN: 'unknown',
};

function normalizeType(t: string): ObjectType {
  return TYPE_MAP[t] ?? 'unknown';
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
    type: normalizeType(omm.OBJECT_TYPE),
    regime: classifyRegime(omm),
    country: omm.COUNTRY_CODE ?? 'TBD',
    launchYear: launchYearOf(omm.LAUNCH_DATE),
    eventId: eventIdOf(omm.OBJECT_ID),
  };
}

/** Fetch and parse the full catalog (local, gitignored file from Space-Track). */
export async function loadCatalog(
  path = '/data/catalog.json',
): Promise<CatalogObject[]> {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`Failed to load catalog: ${path} (${res.status})`);
  const raw = (await res.json()) as OmmRecord[];
  return raw.map(toCatalogObject);
}
