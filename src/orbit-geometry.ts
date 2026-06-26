import type { OmmRecord } from './catalog';

// Pure, dependency-free Keplerian geometry shared by the sieve, the deep screen,
// and the validation harness (so workers can import it without pulling in DOM or
// pool code). Time-independent — derived once from each object's OMM elements.

const RE = 6378.137; // km (matches catalog.ts)
const MU = 398600.4418; // km³/s²
const DEG2RAD = Math.PI / 180;

/** Semi-major axis (km) from mean motion (rev/day) — fallback when no apo/peri. */
function semiMajorFromMeanMotion(revPerDay: number): number {
  const n = (revPerDay * 2 * Math.PI) / 86400; // rad/s
  return Math.cbrt(MU / (n * n));
}

/** Time-independent orbit geometry for the perigee/apogee and MOID filters. */
export interface ObjGeom {
  nx: number; ny: number; nz: number; // orbit-normal unit vector
  px: number; py: number; pz: number; // perigee unit vector
  slr: number; // semi-latus rectum, km
  ecc: number;
  rp: number; // perigee radius, km
  ra: number; // apogee radius, km
}

/** Derive a single object's Keplerian geometry from its OMM record. */
export function objectGeom(omm: OmmRecord): ObjGeom {
  const apoAlt = Number(omm.APOAPSIS);
  const periAlt = Number(omm.PERIAPSIS);
  let raKm: number;
  let rpKm: number;
  if (Number.isFinite(apoAlt) && Number.isFinite(periAlt)) {
    raKm = RE + apoAlt;
    rpKm = RE + periAlt;
  } else {
    const aa = semiMajorFromMeanMotion(Number(omm.MEAN_MOTION));
    const ee = Number(omm.ECCENTRICITY) || 0;
    raKm = aa * (1 + ee);
    rpKm = aa * (1 - ee);
  }
  const aSemi = (raKm + rpKm) / 2;
  const e = (raKm - rpKm) / (raKm + rpKm);

  const inc = Number(omm.INCLINATION) * DEG2RAD;
  const raan = Number(omm.RA_OF_ASC_NODE) * DEG2RAD;
  const argp = Number(omm.ARG_OF_PERICENTER) * DEG2RAD;
  const si = Math.sin(inc), ci = Math.cos(inc);
  const sO = Math.sin(raan), cO = Math.cos(raan);
  const sw = Math.sin(argp), cw = Math.cos(argp);

  return {
    nx: si * sO,
    ny: -si * cO,
    nz: ci,
    px: cO * cw - sO * sw * ci,
    py: sO * cw + cO * sw * ci,
    pz: sw * si,
    slr: aSemi * (1 - e * e),
    ecc: e,
    rp: rpKm,
    ra: raKm,
  };
}

/**
 * Minimum orbit-path distance (km) between two orbits — the nodal MOID the sieve
 * worker computes inline. Coplanar pairs are closest across their radial gap
 * (not zero).
 */
export function pairMoidKm(a: ObjGeom, b: ObjGeom): number {
  const gap = Math.max(a.rp, b.rp) - Math.min(a.ra, b.ra);
  let ux = a.ny * b.nz - a.nz * b.ny;
  let uy = a.nz * b.nx - a.nx * b.nz;
  let uz = a.nx * b.ny - a.ny * b.nx;
  const un = Math.sqrt(ux * ux + uy * uy + uz * uz);
  if (un < 1e-6) return gap > 0 ? gap : 0;
  ux /= un; uy /= un; uz /= un;
  const cosA = ux * a.px + uy * a.py + uz * a.pz;
  const cosB = ux * b.px + uy * b.py + uz * b.pz;
  const dPlus = Math.abs(a.slr / (1 + a.ecc * cosA) - b.slr / (1 + b.ecc * cosB));
  const dMinus = Math.abs(a.slr / (1 - a.ecc * cosA) - b.slr / (1 - b.ecc * cosB));
  return Math.min(dPlus, dMinus);
}
