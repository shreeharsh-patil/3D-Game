import type { CityJob, CityResult, ImageJob, ImageResult, Job, Result } from './protocol';

type Spec = Omit<ImageJob, 'id'> | Omit<CityJob, 'id'>;
/** Worker pool. City chunks stick to one worker per z14 tile so that its decoded file is reused. */
export class Jobs {
  private workers: Worker[];
  private wait = new Map<number, { ok: (r: never) => void; no: (e: Error) => void }>();
  private seq = 0;
  constructor(n = Math.max(2, Math.min(4, (navigator.hardwareConcurrency || 4) - 2))) {
    this.workers = Array.from({ length: n }, () => {
      const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e: MessageEvent<Result>) => {
        const r = e.data, p = this.wait.get(r.id);
        if (!p) return;
        this.wait.delete(r.id);
        if (r.kind === 'fail') p.no(new Error(r.message)); else p.ok(r as never);
      };
      return w;
    });
  }
  run(s: Omit<ImageJob, 'id'>): Promise<ImageResult>;
  run(s: Omit<CityJob, 'id'>): Promise<CityResult>;
  run(s: Spec): Promise<ImageResult | CityResult> {
    const id = ++this.seq;
    const n = this.workers.length, w = s.kind === 'image' ? id % n : ((s.tx >> 1) * 7 + (s.ty >> 1) * 13) % n;
    return new Promise((ok, no) => {
      this.wait.set(id, { ok, no });
      const tr = s.kind === 'city' ? [s.patch.grid.buffer as ArrayBuffer, s.keepOut.buffer as ArrayBuffer] : [];
      this.workers[w].postMessage({ ...s, id } as Job, tr);
    });
  }
  dispose(): void { for (const w of this.workers) w.terminate(); this.wait.clear(); }
}
