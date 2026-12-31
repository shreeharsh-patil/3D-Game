import type { ReactNode } from 'react';

/** 24 px stroke glyphs, shared by the React panels and the DOM label layer. */
export const GLYPH: Record<string, string> = {
  beach: '<path d="M12 21V9M4 11a8 8 0 0 1 16 0zM3 21h18"/>',
  church: '<path d="M12 2v6M9.5 4.5h5M6 21V12l6-4 6 4v9zM10.5 21v-4h3v4"/>',
  temple: '<path d="M12 2v3M8 9c0-3 2-4 4-4s4 1 4 4zM5 21V13h14v8zM7 13V9h10v4M10.5 21v-4h3v4"/>',
  mosque: '<path d="M12 3v2M6 12c0-4 3-6 6-7 3 1 6 3 6 7zM5 21v-9h14v9zM10 21v-4a2 2 0 0 1 4 0v4"/>',
  fort: '<path d="M4 21V8h3v2h3V8h4v2h3V8h3v13zM10 21v-4a2 2 0 0 1 4 0v4"/>',
  museum: '<path d="M3 9l9-6 9 6zM5 9v9M10 9v9M14 9v9M19 9v9M3 21h18"/>',
  waterfall: '<path d="M4 4h16M8 4v9M12 4v11M16 4v9M4 20c2-2 4-2 6 0s4 2 6 0 3-1.5 4-1"/>',
  nature: '<path d="M12 21v-6M12 15c-4 0-6-2-6-5 0-2 1-3 2-3 0-3 2-4 4-4s4 1 4 4c1 0 2 1 2 3 0 3-2 5-6 5z"/>',
  peak: '<path d="M2 20L9 7l4 7 3-4 6 10z"/>',
  view: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  lighthouse: '<path d="M9 21l1-12h4l1 12zM9 9h6M10 9V5l2-2 2 2v4M4 5l3 1M20 5l-3 1"/>',
  food: '<path d="M7 3v18M4 3v5a3 3 0 0 0 6 0V3M17 21v-7M17 14c-2 0-3-3-3-6s1-5 3-5z"/>',
  cafe: '<path d="M4 8h13v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM17 9h2a2 2 0 0 1 0 5h-2M8 2v3M12 2v3"/>',
  bar: '<path d="M4 4h16l-8 9zM12 13v7M8 20h8"/>',
  hotel: '<path d="M3 20V6M3 16h18v4M21 16v-3a3 3 0 0 0-3-3h-8v6"/><circle cx="6.5" cy="12" r="1.6"/>',
  shop: '<path d="M5 8h14l1 13H4zM8.5 8V6a3.5 3.5 0 0 1 7 0v2"/>',
  health: '<path d="M12 4v16M4 12h16"/>',
  school: '<path d="M2 9l10-5 10 5-10 5zM6 11v5c3 3 9 3 12 0v-5"/>',
  bank: '<path d="M3 9l9-5 9 5zM5 9v8M12 9v8M19 9v8M3 20h18"/>',
  fuel: '<path d="M4 21V4h9v17M4 11h9M13 13h3v5a2 2 0 0 0 4 0V9l-3-3"/>',
  police: '<path d="M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z"/>',
  civic: '<path d="M4 21V9l8-6 8 6v12zM9 21v-6h6v6"/>',
  sport: '<circle cx="12" cy="12" r="9"/><path d="M12 3v18M3 12h18"/>',
  plane: '<path d="M12 2c1 0 1.5 1 1.5 3v4l8 5v2l-8-2.5V18l2.5 2v1.5L12 20.5 8 21.5V20l2.5-2v-4.5L2.5 16v-2l8-5V5c0-2 .5-3 1.5-3z"/>',
  train: '<path d="M7 3h10a2 2 0 0 1 2 2v10a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V5a2 2 0 0 1 2-2zM5 11h14M8 18l-2 3M16 18l2 3M9 14.5h.01M15 14.5h.01"/>',
  bus: '<path d="M5 17V6a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v11zM5 12h14M7 17v3M17 17v3M8 14.5h.01M16 14.5h.01"/>',
  ferry: '<path d="M3 13h18l-3 6H6zM6 13V8h12v5M10 8V4h4v4"/>',
  ship: '<path d="M3 13h18l-3 6H6zM7 13V9h7v4M9 9V4"/>',
  bridge: '<path d="M2 16h20M7 20V5M17 20V5M2 13c3-1 5-4 5-8 1 5 9 5 10 0 0 4 2 7 5 8"/>',
  town: '<path d="M4 21V9l5-4 5 4v12M14 21V11h6v10M8 12h2M8 16h2"/>',
  place: '<path d="M12 21s7-6.5 7-12a7 7 0 0 0-14 0c0 5.5 7 12 7 12z"/><circle cx="12" cy="9" r="2.5"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M16.5 16.5L21 21"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5zM3 12.5l9 5 9-5M3 17l9 5 9-5"/>',
  play: '<path d="M7 4l13 8-13 8z"/>', pause: '<path d="M8 4v16M16 4v16"/>', next: '<path d="M9 5l7 7-7 7"/>', prev: '<path d="M15 5l-7 7 7 7"/>',
  car: '<path d="M3 16v-4l2-6h14l2 6v4zM3 12h18M6 16v3M18 16v3"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5h.01"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', minus: '<path d="M5 12h14"/>',
  turn: '<path d="M4 12a8 4 0 1 0 8-4M12 4.5L8.5 8l3.5 3.5"/>',
  locate: '<circle cx="12" cy="12" r="6"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>',
  orbit: '<path d="M4.5 9a8 8 0 0 1 14.5-1M19.5 15A8 8 0 0 1 5 16M19 3v5h-5M5 21v-5h5"/>',
  link: '<path d="M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1"/>',
  target: '<path d="M12 21s7-6.5 7-12a7 7 0 0 0-14 0c0 5.5 7 12 7 12z"/><path d="M9.5 9h5"/>',
  live: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  morning: '<path d="M3 19h18M6 15a6 6 0 0 1 12 0M12 3v4M4 8l2 2M20 8l-2 2"/>',
  noon: '<circle cx="12" cy="12" r="4.5"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M5 5l1.7 1.7M17.3 17.3L19 19M5 19l1.7-1.7M17.3 6.7L19 5"/>',
  golden: '<path d="M3 17h18M6 13a6 6 0 0 1 12 0M8 21h8"/>',
  night: '<path d="M20 14A8.5 8.5 0 0 1 10 4a8.5 8.5 0 1 0 10 10z"/>',
};
/** Category id (or a close synonym) to glyph. */
const ALIAS: Record<string, string> = {
  city: 'town', village: 'town', suburb: 'town', locality: 'town', hamlet: 'town', settlement: 'town', chapel: 'church', cathedral: 'church', worship: 'temple', heritage: 'museum', historic: 'fort', monument: 'museum', attraction: 'museum', gallery: 'museum',
  park: 'nature', garden: 'nature', wildlife: 'nature', forest: 'nature', spring: 'waterfall', water: 'waterfall', lake: 'waterfall', bay: 'beach', cape: 'peak', hill: 'peak', viewpoint: 'view', pier: 'ferry', port: 'ship', restaurant: 'food', pub: 'bar', nightlife: 'bar', stay: 'hotel', lodging: 'hotel', guest_house: 'hotel',
  market: 'shop', shopping: 'shop', hospital: 'health', pharmacy: 'health', medical: 'health', education: 'school', college: 'school', government: 'civic', office: 'civic', leisure: 'sport', sports: 'sport', airport: 'plane', station: 'train', rail: 'train', transport: 'bus', atm: 'bank', finance: 'bank', services: 'civic', service: 'civic', island: 'nature',
};
export const glyphFor = (cat: string): string => GLYPH[cat] ?? GLYPH[ALIAS[cat] ?? 'place'] ?? GLYPH.place;
const SVG = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
export const svgText = (cat: string): string => `<svg ${SVG}>${glyphFor(cat)}</svg>`;

export function Icon({ n, s = 20 }: { n: string; s?: number }): ReactNode {
  return <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden dangerouslySetInnerHTML={{ __html: glyphFor(n) }} />;
}
/** One azulejo: four leaves around a laterite heart. Also the favicon. */
export function Tile({ className, ground = '#fbfcfb' }: { className?: string; ground?: string }): ReactNode {
  return (
    <svg className={className} viewBox="0 0 40 40" aria-hidden>
      <rect width="40" height="40" fill={ground} />
      <path d="M0 0h11A11 11 0 0 1 0 11zM40 0v11A11 11 0 0 1 29 0zM40 40H29a11 11 0 0 1 11-11zM0 40V29a11 11 0 0 1 11 11z" fill="#1c4fa8" />
      <path d="M20 4c5 4 5 9 0 14-5-5-5-10 0-14zM36 20c-4 5-9 5-14 0 5-5 10-5 14 0zM20 36c-5-4-5-9 0-14 5 5 5 10 0 14zM4 20c4-5 9-5 14 0-5 5-10 5-14 0z" fill="#1c4fa8" />
      <circle cx="20" cy="20" r="3.2" fill="#b0452a" />
    </svg>
  );
}
