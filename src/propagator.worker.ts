import * as satellite from 'satellite.js';
import type { TleRecord } from './tle-parser';

export interface PropagateRequest {
  id: number;
  records: TleRecord[];
  timeMs: number;
}

/** A single propagated position. Angles in radians, altitude in km (geodetic). */
export interface PropagatedPoint {
  catNum: string;
  name: string;
  lonRad: number;
  latRad: number;
  altKm: number;
}

export interface PropagateResponse {
  id: number;
  points: PropagatedPoint[];
}

// `self` in a worker is the global scope; cast to Worker for typed postMessage.
const ctx = self as unknown as Worker;

ctx.addEventListener('message', (e: MessageEvent<PropagateRequest>) => {
  const { id, records, timeMs } = e.data;
  const date = new Date(timeMs);

  // GMST (Greenwich Mean Sidereal Time) is identical for every object at a
  // given instant — compute it once, not per object. Skipping this step is the
  // classic bug that renders everything in plausible-but-wrong positions.
  const gmst = satellite.gstime(date);

  const points: PropagatedPoint[] = [];
  for (const rec of records) {
    const satrec = satellite.twoline2satrec(rec.line1, rec.line2);

    // propagate() returns position/velocity in the TEME/ECI frame (km).
    const pv = satellite.propagate(satrec, date);
    if (!pv || !pv.position) continue; // propagation failed (e.g. decayed object)

    const { x, y, z } = pv.position;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;

    // ECI -> geodetic lat/lon/height. This is the reliable route that avoids
    // hand-rolling the TEME->ECEF rotation.
    const geo = satellite.eciToGeodetic(pv.position, gmst);
    points.push({
      catNum: rec.line1.slice(2, 7).trim(),
      name: rec.name,
      lonRad: geo.longitude,
      latRad: geo.latitude,
      altKm: geo.height,
    });
  }

  const res: PropagateResponse = { id, points };
  ctx.postMessage(res);
});
