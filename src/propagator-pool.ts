import type { OmmRecord } from './catalog';
import type { WorkerResponse } from './propagator.worker';

/**
 * Pool of SGP4 workers. The catalog is split into N contiguous slices, one per
 * worker; each worker caches its slice's satrecs (init) and propagates them per
 * tick in parallel. Results are written back into one shared, reused buffer at
 * each slice's offset, so a tick costs no per-frame allocation on the main
 * thread. At most one tick is in flight at a time (the caller awaits each).
 */
export class PropagatorPool {
  private workers: Worker[] = [];
  private offsets: number[] = []; // float offset into `merged` per worker
  private merged = new Float64Array(0);
  private nextId = 1;
  private tickId = 0;
  private remaining = 0;
  private tickResolve: ((positions: Float64Array) => void) | null = null;
  // Velocity sampling (collision-risk model) — separate state from the hot
  // tick path so a one-off sample can't disturb in-flight position ticks.
  private sampleId = 0;
  private sampleRemaining = 0;
  private sampleMerged = new Float64Array(0);
  private sampleResolve: ((velocities: Float64Array) => void) | null = null;

  /** Default worker count: leave a core for the main/render thread. */
  static defaultWorkerCount(): number {
    const cores = navigator.hardwareConcurrency || 4;
    return Math.max(2, Math.min(cores - 1, 8));
  }

  async init(
    records: OmmRecord[],
    workerCount = PropagatorPool.defaultWorkerCount(),
  ): Promise<void> {
    const n = Math.max(1, Math.min(workerCount, records.length));
    const sliceSize = Math.ceil(records.length / n);
    this.merged = new Float64Array(records.length * 3);

    const initWaits: Promise<void>[] = [];
    let start = 0;
    for (let w = 0; w < n && start < records.length; w++) {
      const slice = records.slice(start, start + sliceSize);
      const offset = start * 3;
      const worker = new Worker(
        new URL('./propagator.worker.ts', import.meta.url),
        { type: 'module' },
      );
      this.workers.push(worker);
      this.offsets.push(offset);

      let resolveInit: () => void;
      initWaits.push(new Promise<void>((r) => (resolveInit = r)));

      worker.addEventListener('message', (e: MessageEvent<WorkerResponse>) => {
        const msg = e.data;
        if (msg.type === 'init-done') {
          resolveInit();
          return;
        }
        if (msg.type === 'sample') {
          if (msg.id === this.sampleId && this.sampleResolve) {
            this.sampleMerged.set(msg.velocities, offset);
            if (--this.sampleRemaining === 0) {
              const resolve = this.sampleResolve;
              this.sampleResolve = null;
              resolve(this.sampleMerged);
            }
          }
          return;
        }
        // tick result for the current in-flight tick
        if (msg.id === this.tickId && this.tickResolve) {
          this.merged.set(msg.positions, offset);
          if (--this.remaining === 0) {
            const resolve = this.tickResolve;
            this.tickResolve = null;
            resolve(this.merged);
          }
        }
      });

      worker.postMessage({ type: 'init', records: slice });
      start += slice.length;
    }

    await Promise.all(initWaits);
  }

  /** Propagate the whole catalog to `time`; resolves with [lon,lat,alt]×N. */
  tick(time: Date): Promise<Float64Array> {
    const id = this.nextId++;
    this.tickId = id;
    this.remaining = this.workers.length;
    const timeMs = time.getTime();
    return new Promise((resolve) => {
      this.tickResolve = resolve;
      for (const worker of this.workers) {
        worker.postMessage({ type: 'tick', id, timeMs });
      }
    });
  }

  /**
   * One-off: propagate the whole catalog to `time` and resolve with ECI
   * velocity triplets (km/s) per object. Used by the collision-risk model to
   * estimate relative velocities; not on the per-frame render path.
   */
  sampleVelocities(time: Date): Promise<Float64Array> {
    const id = this.nextId++;
    this.sampleId = id;
    this.sampleRemaining = this.workers.length;
    if (this.sampleMerged.length !== this.merged.length) {
      this.sampleMerged = new Float64Array(this.merged.length);
    }
    const timeMs = time.getTime();
    return new Promise((resolve) => {
      this.sampleResolve = resolve;
      for (const worker of this.workers) {
        worker.postMessage({ type: 'sample', id, timeMs });
      }
    });
  }

  get workerCount(): number {
    return this.workers.length;
  }
}
