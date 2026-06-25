import * as satellite from 'satellite.js';
import type { OmmRecord } from './catalog';

// Stateful worker: parse a slice of OMM records into satrecs once (init), then
// propagate them on every tick. One pool spawns N of these across the catalog.

export interface InitMessage {
  type: 'init';
  records: OmmRecord[];
}
export interface TickMessage {
  type: 'tick';
  id: number;
  timeMs: number;
}
/**
 * One-off request for ECI velocity vectors (km/s) — used by the collision-risk
 * model to estimate relative velocities, not on the hot render path.
 */
export interface SampleMessage {
  type: 'sample';
  id: number;
  timeMs: number;
}
export type WorkerRequest = InitMessage | TickMessage | SampleMessage;

export interface InitDoneMessage {
  type: 'init-done';
  count: number;
}
export interface TickResultMessage {
  type: 'tick';
  id: number;
  // Flat [x, y, z] ECEF triplets per satellite (metres), in init order — ready
  // to drop straight into a Cesium.Cartesian3 (its fixed frame is ECEF). A
  // failed/decayed propagation is encoded as NaN.
  positions: Float64Array;
}
export interface SampleResultMessage {
  type: 'sample';
  id: number;
  // Flat [vx, vy, vz] ECI velocity triplets (km/s) per satellite, in init
  // order. Relative velocity between two objects is frame-correct in the
  // inertial frame, so we emit ECI velocity unrotated (NaN on failure).
  velocities: Float64Array;
}
export type WorkerResponse =
  | InitDoneMessage
  | TickResultMessage
  | SampleResultMessage;

const ctx = self as unknown as Worker;
let satrecs: satellite.SatRec[] = [];

ctx.addEventListener('message', (e: MessageEvent<WorkerRequest>) => {
  const msg = e.data;

  if (msg.type === 'init') {
    // OMM JSON → satrec (handles 6+ digit catalog numbers, unlike TLE).
    // Space-Track returns numeric OMM fields as strings; json2satrec coerces
    // them fine at runtime, so cast past its stricter declared types.
    type OmmArg = Parameters<typeof satellite.json2satrec>[0];
    satrecs = msg.records.map((r) =>
      satellite.json2satrec(r as unknown as OmmArg),
    );
    const done: InitDoneMessage = { type: 'init-done', count: satrecs.length };
    ctx.postMessage(done);
    return;
  }

  if (msg.type === 'sample') {
    // Velocity-only pass for the collision-risk model (one-off, not per frame).
    const date = new Date(msg.timeMs);
    const velocities = new Float64Array(satrecs.length * 3);
    for (let i = 0; i < satrecs.length; i++) {
      let vx = NaN;
      let vy = NaN;
      let vz = NaN;
      const pv = satellite.propagate(satrecs[i], date);
      if (pv && pv.velocity) {
        const v = pv.velocity;
        if (Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)) {
          vx = v.x; // ECI km/s — left unrotated (relative velocity is frame-correct)
          vy = v.y;
          vz = v.z;
        }
      }
      velocities[i * 3] = vx;
      velocities[i * 3 + 1] = vy;
      velocities[i * 3 + 2] = vz;
    }
    const out: SampleResultMessage = { type: 'sample', id: msg.id, velocities };
    ctx.postMessage(out, [velocities.buffer]);
    return;
  }

  const date = new Date(msg.timeMs);
  // GMST is identical for all objects at a given instant — compute it once.
  const gmst = satellite.gstime(date);
  const positions = new Float64Array(satrecs.length * 3);

  for (let i = 0; i < satrecs.length; i++) {
    let x = NaN;
    let y = NaN;
    let z = NaN;

    const pv = satellite.propagate(satrecs[i], date);
    if (pv && pv.position) {
      const p = pv.position;
      if (Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)) {
        // ECI → ECEF (a GMST rotation). Cesium's fixed frame is ECEF, so this
        // drops straight into a Cartesian3 — no geodetic/trig on the main thread.
        const ecf = satellite.eciToEcf(p, gmst);
        x = ecf.x * 1000; // km → m
        y = ecf.y * 1000;
        z = ecf.z * 1000;
      }
    }

    positions[i * 3] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z;
  }

  const res: TickResultMessage = { type: 'tick', id: msg.id, positions };
  ctx.postMessage(res, [positions.buffer]); // transfer (zero-copy)
});
