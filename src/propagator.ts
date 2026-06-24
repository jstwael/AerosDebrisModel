import type { TleRecord } from './tle-parser';
import type {
  PropagatedPoint,
  PropagateRequest,
  PropagateResponse,
} from './propagator.worker';

export type { PropagatedPoint };

/**
 * Main-thread handle to the SGP4 propagation worker. Each propagate() call
 * resolves with positions for the given records at the given time. All the
 * heavy SGP4 math runs off the UI thread.
 */
export class Propagator {
  private worker: Worker;
  private nextId = 1;
  private pending = new Map<number, (points: PropagatedPoint[]) => void>();

  constructor() {
    this.worker = new Worker(
      new URL('./propagator.worker.ts', import.meta.url),
      { type: 'module' },
    );
    this.worker.addEventListener(
      'message',
      (e: MessageEvent<PropagateResponse>) => {
        const resolve = this.pending.get(e.data.id);
        if (resolve) {
          this.pending.delete(e.data.id);
          resolve(e.data.points);
        }
      },
    );
  }

  propagate(records: TleRecord[], time: Date): Promise<PropagatedPoint[]> {
    const id = this.nextId++;
    const req: PropagateRequest = { id, records, timeMs: time.getTime() };
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      this.worker.postMessage(req);
    });
  }
}
