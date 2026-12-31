import type { Earth, Layer } from '../engine';
import type { Landmarks } from '../landmarks';
import type { Structures } from '../structures';

/** What the UI needs from src/earth/vehicles.ts. */
export interface VehicleInfo {
  id: string; kind: 'plane' | 'train' | 'bus' | 'ferry' | 'ship'; code: string; title: string; from?: string; to?: string; next?: string;
  speedKmh: number; altM?: number; headingDeg: number; x: number; y: number; z: number; live: boolean; note: string;
}
export interface VehicleLayer extends Layer {
  list(): VehicleInfo[]; get(id: string): VehicleInfo | null | undefined; pick(px: number, py: number): VehicleInfo | string | null | undefined; follow(id: string | null): void;
  show?: unknown; traffic?: unknown; status?: { aircraftOk: boolean; aircraftCount: number };
}
type Module = { Vehicles: new (earth: Earth, structures?: Structures | null, landmarks?: Landmarks | null) => VehicleLayer };
// A glob rather than an import: the map must build and run when the vehicle module is absent
const found = import.meta.glob<Module>('../vehicles.ts');
export async function loadVehicles(earth: Earth, structures: Structures | null, landmarks: Landmarks | null): Promise<VehicleLayer | null> {
  const get = Object.values(found)[0];
  if (!get) return null;
  try { return new (await get()).Vehicles(earth, structures, landmarks); } catch (e) { console.warn('Vehicles are not available', e); return null; }
}
