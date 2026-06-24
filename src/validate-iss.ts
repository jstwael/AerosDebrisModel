import * as satellite from 'satellite.js';
import type { TleRecord } from './tle-parser';

const RAD2DEG = 180 / Math.PI;

interface IssTrackerResponse {
  latitude: number;
  longitude: number;
  altitude: number; // km
}

/**
 * Mandatory sanity check (see CLAUDE.md): propagate the ISS to `time` with our
 * SGP4 pipeline and compare against a live online tracker at the same instant.
 * The two should agree within a fraction of a degree. If they don't, the bug is
 * almost always a missing/incorrect GMST or frame conversion.
 *
 * Self-contained (propagates the one ISS object directly) so it stays
 * independent of the animation propagator. Logs PASS/FAIL to the console.
 */
export async function validateIss(
  issTle: TleRecord,
  time: Date,
): Promise<boolean> {
  const satrec = satellite.twoline2satrec(issTle.line1, issTle.line2);
  const pv = satellite.propagate(satrec, time);
  if (!pv || !pv.position) {
    console.error('ISS validation: propagation produced no position');
    return false;
  }
  const gmst = satellite.gstime(time);
  const geo = satellite.eciToGeodetic(pv.position, gmst);

  const myLat = geo.latitude * RAD2DEG;
  let myLon = geo.longitude * RAD2DEG;
  while (myLon > 180) myLon -= 360;
  while (myLon < -180) myLon += 360;

  console.log(
    `ISS (SGP4): lat ${myLat.toFixed(3)}°, lon ${myLon.toFixed(3)}°, alt ${geo.height.toFixed(1)} km`,
  );

  // Query the live tracker at the exact same timestamp to remove timing skew.
  const ts = Math.floor(time.getTime() / 1000);
  let ref: IssTrackerResponse | null = null;
  try {
    const res = await fetch(
      `https://api.wheretheiss.at/v1/satellites/25544?timestamp=${ts}`,
    );
    if (res.ok) ref = (await res.json()) as IssTrackerResponse;
  } catch (err) {
    console.warn('ISS validation: could not reach live tracker', err);
  }

  if (!ref) {
    console.warn('ISS validation: skipped live comparison (no tracker data)');
    return false;
  }

  const dLat = Math.abs(myLat - ref.latitude);
  let dLon = Math.abs(myLon - ref.longitude);
  if (dLon > 180) dLon = 360 - dLon; // shortest angular distance across the seam

  console.log(
    `ISS (live): lat ${ref.latitude.toFixed(3)}°, lon ${ref.longitude.toFixed(3)}°, alt ${ref.altitude.toFixed(1)} km`,
  );

  const pass = dLat < 0.5 && dLon < 0.5;
  console.log(
    `ISS validation ${pass ? 'PASS ✓' : 'FAIL ✗'} — Δlat ${dLat.toFixed(3)}°, Δlon ${dLon.toFixed(3)}°`,
  );
  return pass;
}
