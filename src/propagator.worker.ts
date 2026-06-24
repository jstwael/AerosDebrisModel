import * as satellite from 'satellite.js';
import type { TleRecord } from './tle-parser';

// Stateful worker: parse TLEs into satrecs once (init), then propagate them on
// every tick. Parsing is comparatively expensive, so caching the satrecs is
// what makes per-frame animation of a few thousand objects affordable.

export interface InitMessage {
  type: 'init';
  records: TleRecord[];
}
export interface TickMessage {
  type: 'tick';
  id: number;
  timeMs: number;
}
export type WorkerRequest = InitMessage | TickMessage;

export interface InitDoneMessage {
  type: 'init-done';
  count: number;
}
export interface TickResultMessage {
  type: 'tick';
  id: number;
  // Flat [lon, lat, alt] triplets per satellite, in init order. Angles in
  // radians, altitude in km. A failed/decayed propagation is encoded as NaN.
  positions: Float64Array;
}
export type WorkerResponse = InitDoneMessage | TickResultMessage;

const ctx = self as unknown as Worker;
let satrecs: satellite.SatRec[] = [];

ctx.addEventListener('message', (e: MessageEvent<WorkerRequest>) => {
  const msg = e.data;

  if (msg.type === 'init') {
    satrecs = msg.records.map((r) => satellite.twoline2satrec(r.line1, r.line2));
    const done: InitDoneMessage = { type: 'init-done', count: satrecs.length };
    ctx.postMessage(done);
    return;
  }

  // tick: propagate every cached satrec to the requested time.
  const date = new Date(msg.timeMs);
  // GMST is identical for all objects at a given instant — compute it once.
  const gmst = satellite.gstime(date);
  const positions = new Float64Array(satrecs.length * 3);

  for (let i = 0; i < satrecs.length; i++) {
    let lon = NaN;
    let lat = NaN;
    let alt = NaN;

    const pv = satellite.propagate(satrecs[i], date);
    if (pv && pv.position) {
      const { x, y, z } = pv.position;
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
        const geo = satellite.eciToGeodetic(pv.position, gmst);
        lon = geo.longitude;
        lat = geo.latitude;
        alt = geo.height;
      }
    }

    positions[i * 3] = lon;
    positions[i * 3 + 1] = lat;
    positions[i * 3 + 2] = alt;
  }

  const res: TickResultMessage = { type: 'tick', id: msg.id, positions };
  // Transfer the buffer (zero-copy) instead of structured-cloning it.
  ctx.postMessage(res, [positions.buffer]);
});
