import type { TleRecord } from './tle-parser';
import type { WorkerRequest, WorkerResponse } from './propagator.worker';

/**
 * Main-thread handle to the stateful SGP4 worker. Call init() once with every
 * satellite, then tick(time) per animation frame to get fresh positions. All
 * the SGP4 math runs off the UI thread.
 */
export class Propagator {
  private worker: Worker;
  private nextId = 1;
  private pendingTicks = new Map<number, (positions: Float64Array) => void>();
  private initResolve: (() => void) | null = null;

  constructor() {
    this.worker = new Worker(
      new URL('./propagator.worker.ts', import.meta.url),
      { type: 'module' },
    );
    this.worker.addEventListener(
      'message',
      (e: MessageEvent<WorkerResponse>) => {
        const msg = e.data;
        if (msg.type === 'init-done') {
          this.initResolve?.();
          this.initResolve = null;
        } else {
          const resolve = this.pendingTicks.get(msg.id);
          if (resolve) {
            this.pendingTicks.delete(msg.id);
            resolve(msg.positions);
          }
        }
      },
    );
  }

  /** Send all satellites to the worker; resolves once satrecs are built. */
  init(records: TleRecord[]): Promise<void> {
    return new Promise((resolve) => {
      this.initResolve = resolve;
      const req: WorkerRequest = { type: 'init', records };
      this.worker.postMessage(req);
    });
  }

  /** Propagate all satellites to `time`; resolves with flat [lon,lat,alt]×N. */
  tick(time: Date): Promise<Float64Array> {
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.pendingTicks.set(id, resolve);
      const req: WorkerRequest = { type: 'tick', id, timeMs: time.getTime() };
      this.worker.postMessage(req);
    });
  }
}
