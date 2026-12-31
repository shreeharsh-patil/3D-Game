import type { PackedMesh } from './meshBuilder';

export interface HeightPatch { grid: Uint16Array; w: number; h: number; x0: number; z0: number; cell: number; scale: number }
export interface ImageJob { kind: 'image'; id: number; z: number; tx: number; ty: number }
export interface CityJob { kind: 'city'; id: number; tx: number; ty: number; patch: HeightPatch; keepOut: Float32Array; hasData: boolean; /** full-size photo (16 tiles) instead of the quick one (4) */ fine: boolean }
export type Job = ImageJob | CityJob;

/** Instanced trees of one z16 cell: x,y,z,height (int16, 2 cm units; height in 1/100 m) and tint. */
export interface TreeSet { pos: Int16Array; tint: Uint8Array; n: number }
export interface RoadLines { pts: Float32Array; start: Uint32Array; meta: Uint8Array; width: Float32Array; name: Int32Array; names: string[] }
export interface CityResult {
  kind: 'city'; id: number;
  /** Height that local y = 0 stands for. */
  y0: number;
  near: PackedMesh | null; far: PackedMesh | null; roads: PackedMesh | null;
  trees: Array<{ leaf: TreeSet; palm: TreeSet }>;
  lines: RoadLines; buildings: number; image: ImageBitmap | null;
}
export interface ImageResult { kind: 'image'; id: number; image: ImageBitmap | null }
export interface FailResult { kind: 'fail'; id: number; message: string }
export type Result = CityResult | ImageResult | FailResult;
