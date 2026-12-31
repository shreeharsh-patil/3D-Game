import { toLocal } from './geo';

export interface PlaceDetails {
  /** Key into wiki.json */
  w?: string; web?: string; tel?: string; hours?: string; addr?: string; desc?: string; ele?: number; cuisine?: string; stars?: string;
  /** Taluka the place lies in */
  town?: string;
}
export interface Place {
  id: number; name: string; cat: string; lon: number; lat: number; x: number; z: number; rank: number; d: PlaceDetails | null;
  /** Stable slug for links */
  key: string;
}
export interface WikiImage { src: string; w: number; h: number; by: string; lic: string; licu?: string; page: string }
/** t title, x text, u article, y year of inception */
export interface WikiInfo { t: string; x: string; u: string; y?: number; img?: WikiImage }
export interface CategoryMeta { label: string; color: string; icon: string }

export const CATEGORY_META: Record<string, CategoryMeta> = {
  city: { label: 'City', color: '#f4f1ea', icon: 'Building2' },
  town: { label: 'Town', color: '#f4f1ea', icon: 'Building2' },
  village: { label: 'Village', color: '#e4ddcc', icon: 'House' },
  locality: { label: 'Locality', color: '#cfc8b8', icon: 'MapPin' },
  island: { label: 'Island', color: '#8fd6c4', icon: 'TreePalm' },
  beach: { label: 'Beach', color: '#f3c969', icon: 'Umbrella' },
  fort: { label: 'Fort', color: '#d98e5f', icon: 'Castle' },
  church: { label: 'Church', color: '#e9eef5', icon: 'Church' },
  temple: { label: 'Temple', color: '#f29b4b', icon: 'Flame' },
  mosque: { label: 'Mosque', color: '#7cc79a', icon: 'MoonStar' },
  heritage: { label: 'Heritage', color: '#d7a77a', icon: 'Landmark' },
  museum: { label: 'Museum', color: '#b79be0', icon: 'GalleryVerticalEnd' },
  waterfall: { label: 'Waterfall', color: '#74c7ec', icon: 'Waves' },
  viewpoint: { label: 'Viewpoint', color: '#9ed1f0', icon: 'Binoculars' },
  nature: { label: 'Nature', color: '#86c56f', icon: 'Trees' },
  bridge: { label: 'Bridge', color: '#b8c4d0', icon: 'Waypoints' },
  airport: { label: 'Airport', color: '#a9c8ff', icon: 'Plane' },
  station: { label: 'Railway station', color: '#ffb35c', icon: 'TrainFront' },
  ferry: { label: 'Ferry', color: '#7fd0e6', icon: 'Ship' },
  transport: { label: 'Transport', color: '#a8b7c9', icon: 'Bus' },
  hotel: { label: 'Stay', color: '#c9a7e8', icon: 'BedDouble' },
  restaurant: { label: 'Restaurant', color: '#ff9b85', icon: 'Utensils' },
  cafe: { label: 'Cafe', color: '#d9a679', icon: 'Coffee' },
  bar: { label: 'Bar and nightlife', color: '#f285b5', icon: 'Martini' },
  market: { label: 'Market', color: '#f0b95a', icon: 'Store' },
  shop: { label: 'Shop', color: '#d5c08a', icon: 'ShoppingBag' },
  hospital: { label: 'Health', color: '#ff7f7f', icon: 'Cross' },
  pharmacy: { label: 'Pharmacy', color: '#7edba0', icon: 'Pill' },
  school: { label: 'Education', color: '#8db4f2', icon: 'GraduationCap' },
  police: { label: 'Police', color: '#7f9cf5', icon: 'Shield' },
  bank: { label: 'Bank', color: '#9cc8a8', icon: 'Banknote' },
  fuel: { label: 'Fuel', color: '#e8a36b', icon: 'Fuel' },
  sport: { label: 'Sport', color: '#a5d86e', icon: 'Trophy' },
  other: { label: 'Place', color: '#c4c8cc', icon: 'MapPin' },
};

const fold = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’`.]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** Other everyday spellings, so that both find the place. */
const ALIAS: Array<[RegExp, string]> = [[/\bpanaji\b/, 'panjim'], [/\bpanjim\b/, 'panaji'], [/\bmargao\b/, 'madgaon'], [/\bmadgaon\b/, 'margao'], [/^goa international airport/, 'dabolim airport goi'], [/^manohar international/, 'mopa airport gox'], [/\bmang(u)?eshi?\b/, 'mangeshi mangueshi'], [/^old goa$/, 'velha goa'], [/^canacona$/, 'chaudi'], [/\bpalolem\b/, 'palolim'], [/\bvasco\b/, 'mormugao'], [/\bkalangut|calangute\b/, 'calangut']];
const CELL = 1000;
const cellKey = (cx: number, cz: number) => (cx + 4096) * 8192 + cz + 4096;

export class Places {
  readonly all: Place[];
  /** Folded names, each word start marked by a space: " fort aguada" */
  private hay: string[];
  /** Folded name without the other spellings */
  private names: string[];
  private extra: string[];
  private keys = new Map<string, Place>();
  private grid = new Map<number, Place[]>();
  private wikiFile: Promise<Record<string, WikiInfo>> | null = null;

  private constructor(raw: { cats: string[]; towns: string[]; places: Array<[string, number, number, number, number, (Omit<PlaceDetails, 'town'> & { town?: number }) | 0]> }) {
    this.hay = []; this.names = []; this.extra = [];
    this.all = raw.places.map(([name, c, lon, lat, rank, d], id) => {
      const cat = raw.cats[c], p = toLocal(lon, lat), f = fold(name), slug = f.replace(/ /g, '-') || cat;
      // Unique names keep a clean link; repeats get their position, which survives data updates
      let key = slug;
      if (this.keys.has(key)) key = `${slug}-${Math.round(lat * 1e4)}-${Math.round(lon * 1e4)}`;
      while (this.keys.has(key)) key += 'b';
      const place: Place = { id, name, cat, lon, lat, x: p.x, z: p.z, rank, d: d ? { ...d, town: d.town === undefined ? undefined : raw.towns[d.town] } : null, key };
      this.keys.set(key, place);
      const alt = ALIAS.filter(([re]) => re.test(f)).map(([, a]) => ` ${a}`).join('');
      this.names.push(` ${f}`);
      this.hay.push(` ${f}${alt}`);
      this.extra.push(` ${fold(`${CATEGORY_META[cat]?.label ?? cat} ${place.d?.town ?? ''} ${place.d?.cuisine ?? ''}`)}`);
      const g = cellKey(Math.floor(p.x / CELL), Math.floor(p.z / CELL)), l = this.grid.get(g);
      if (l) l.push(place); else this.grid.set(g, [place]);
      return place;
    });
  }

  static async load(): Promise<Places> {
    const r = await fetch('/earth/places.json');
    if (!r.ok) throw new Error(`Places could not be loaded (${r.status})`);
    return new Places(await r.json());
  }

  /** Every word must match the start of a word in the name; category, taluka and cuisine count for less. */
  search(q: string, limit = 12): Place[] {
    const f = fold(q);
    if (!f) return [];
    const words = f.split(' ').map((w) => ` ${w}`), hits: Array<{ p: Place; s: number }> = [];
    for (let i = 0; i < this.all.length; i++) {
      const h = this.hay[i];
      let s = this.all[i].rank, inName = 0, ok = true;
      for (const w of words) {
        if (h.includes(w)) inName++;
        else if (this.extra[i].includes(w)) s -= 12;
        else if (w.length > 4 && h.includes(w.slice(1))) s -= 30;
        else { ok = false; break; }
      }
      if (!ok) continue;
      if (this.names[i] === ` ${f}`) s += 55;
      else if (this.names[i].startsWith(` ${f}`)) s += 30;
      else if (h.includes(` ${f}`)) s += 16;
      s += (inName / words.length) * 20 - Math.min(10, this.names[i].length * 0.1);
      hits.push({ p: this.all[i], s });
    }
    return hits.sort((a, b) => b.s - a.s).slice(0, limit).map((e) => e.p);
  }

  byKey(k: string): Place | undefined { return this.keys.get(k); }

  nearest(x: number, z: number, maxM: number): Place | null {
    const r = Math.ceil(maxM / CELL), cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    let best: Place | null = null, bd = maxM;
    const test = (l: Place[] | undefined) => { if (l) for (const p of l) { const d = Math.hypot(p.x - x, p.z - z); if (d < bd) { bd = d; best = p; } } };
    if (r > 12) test(this.all);
    else for (let j = cz - r; j <= cz + r; j++) for (let i = cx - r; i <= cx + r; i++) test(this.grid.get(cellKey(i, j)));
    return best;
  }

  async wiki(p: Place): Promise<WikiInfo | null> {
    if (!p.d?.w) return null;
    this.wikiFile ??= fetch('/earth/wiki.json').then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); });
    try { return (await this.wikiFile)[p.d.w] ?? null; } catch { this.wikiFile = null; return null; }
  }
}
