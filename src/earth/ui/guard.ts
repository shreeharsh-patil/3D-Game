import type { Earth, Frame, Layer } from '../engine';
import type { VehicleLayer } from './vehicleApi';

const LIMIT = 3;
/** The engine draws after updating its layers, so one layer that throws would freeze the map. Switch it off instead. */
export function guardLayer<T extends Layer>(name: string, l: T, onBroken?: () => void): T {
  const update = l.update.bind(l), dispose = l.dispose.bind(l); let bad = 0;
  l.update = (f: Frame) => {
    if (bad >= LIMIT) return;
    try { update(f); } catch (e) { if (++bad === 1) console.warn(`${name} had a problem`, e); if (bad === LIMIT) { console.warn(`${name} switched off`); onBroken?.(); } }
  };
  l.dispose = () => { try { dispose(); } catch (e) { console.warn(`${name} did not close cleanly`, e); } };
  return l;
}
export function guardVehicles(earth: Earth, v: VehicleLayer, onBroken: () => void): VehicleLayer {
  let off = false, warned = false;
  const list = v.list.bind(v), get = v.get.bind(v), pick = v.pick.bind(v), follow = v.follow.bind(v);
  const safe = <R>(f: () => R, other: R): R => { if (off) return other; try { return f(); } catch (e) { if (!warned) { warned = true; console.warn('Vehicles had a problem', e); } return other; } };
  const release = () => { earth.follow = null; if (earth.controls) earth.controls.locked = false; };
  v.list = () => safe(list, []); v.get = (id) => safe(() => get(id), null); v.pick = (x, y) => safe(() => pick(x, y), null);
  v.follow = (id) => {
    if (off) { release(); return; }
    try {
      follow(id); const step = earth.follow;
      if (step) earth.follow = (dt) => { try { return step(dt); } catch (e) { console.warn('Ride along stopped', e); release(); return undefined; } };
    } catch (e) { console.warn('Ride along is not available', e); release(); }
  };
  return guardLayer('Vehicles', v, () => { off = true; release(); onBroken(); });
}
