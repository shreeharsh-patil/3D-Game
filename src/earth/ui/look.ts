import { CATEGORY_META, type Place } from '../places';
import type { LabelItem } from '../labels';
import { reachFor } from '../labels';

/** Badge colours, dark enough for a white glyph. */
const COLOR: Record<string, string> = {
  beach: '#a86a08', fort: '#8f3d22', heritage: '#8a5327', museum: '#6a4fa3', church: '#2f62b8', temple: '#c0531a', mosque: '#1f7a57',
  waterfall: '#0f7ca3', viewpoint: '#0f7ca3', nature: '#2f7a35', island: '#2f7a35', airport: '#33508f', station: '#7a4b12', ferry: '#0c7285', transport: '#4b5d78', bridge: '#4b5d78',
  restaurant: '#b33d3d', cafe: '#8a5a36', bar: '#a3326f', hotel: '#6a4fa3', market: '#97650a', shop: '#6f6420', hospital: '#b32b3a', pharmacy: '#1f7a57',
  school: '#33508f', police: '#33508f', bank: '#3d6a4d', fuel: '#8a5327', sport: '#4c7419', other: '#4b5d78',
};
export const colorOf = (cat: string): string => COLOR[cat] ?? '#1c4fa8';
export const labelOf = (cat: string): string => CATEGORY_META[cat]?.label ?? 'Place';
const TOWN = new Set(['city', 'town', 'village', 'locality']);
export const isTown = (cat: string): boolean => TOWN.has(cat);

export interface Group { id: string; label: string; icon: string; cats: string[] }
export const GROUPS: Group[] = [
  { id: 'beach', label: 'Beaches', icon: 'beach', cats: ['beach'] },
  { id: 'fort', label: 'Forts', icon: 'fort', cats: ['fort', 'heritage', 'museum'] },
  { id: 'church', label: 'Churches', icon: 'church', cats: ['church'] },
  { id: 'temple', label: 'Temples', icon: 'temple', cats: ['temple'] },
  { id: 'nature', label: 'Nature', icon: 'nature', cats: ['waterfall', 'nature', 'viewpoint', 'island'] },
  { id: 'food', label: 'Food', icon: 'food', cats: ['restaurant', 'cafe', 'bar'] },
  { id: 'hotel', label: 'Stays', icon: 'hotel', cats: ['hotel'] },
];
export function toLabel(p: Place, lifted = false): LabelItem {
  const town = isTown(p.cat), big = p.cat === 'city' || p.cat === 'town', k = p.rank / 100;
  return {
    key: p.key, text: p.name, x: p.x, z: p.z, icon: p.cat, color: colorOf(p.cat), style: big ? 'town' : town ? 'minor' : 'spot',
    reach: lifted ? Math.max(14000, reachFor(k, false)) : town ? (big ? reachFor(k, true) : 5000 + k * 9000) : reachFor(k, false),
    weight: k * 10 + (big ? 3 : town ? 0.6 : 0),
  };
}
export const km = (m: number): string => (m < 950 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : m < 9950 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 1000)} km`);
/** Comfortable distance to look at a place from. */
export const viewDist = (p: Place): number => ({ city: 3800, town: 3000, village: 1700, locality: 1200, island: 2400, beach: 1100, airport: 3200, nature: 1800, waterfall: 1100, fort: 750, bridge: 1000 })[p.cat] ?? 430;
