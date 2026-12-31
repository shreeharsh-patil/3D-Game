import { useEffect, useRef, type ReactNode } from 'react';
import { Icon, Tile } from './icons';
import type { FailKind } from './session';

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const was = document.activeElement as HTMLElement | null; box.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); return; }
      if (e.key !== 'Tab' || !box.current) return;
      const f = box.current.querySelectorAll<HTMLElement>('a[href],button'), a = f[0], z = f[f.length - 1], on = document.activeElement;
      if (e.shiftKey && (on === a || on === box.current)) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && on === z) { e.preventDefault(); a.focus(); }
    };
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('keydown', key, true); was?.focus?.(); };
  }, [onClose]);
  return (
    <div className="ea-modal" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="ea-panel ea-dialog" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={box}>
        <button className="ea-ico ea-close" aria-label="Close" onClick={onClose}><Icon n="close" /></button>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

const MOVES: Array<[string, string]> = [
  ['Move', 'Drag, or W A S D'], ['Turn and tilt', 'Right-drag or Ctrl-drag, or Q E and R F'], ['Zoom', 'Scroll, double-click, or + and -'], ['Move faster', 'Hold Shift'],
  ['Touch: move', 'One finger'], ['Touch: zoom and turn', 'Pinch and twist'], ['Touch: tilt', 'Two fingers up or down'], ['Search', '/'], ['Face north', 'N'], ['Close or stop', 'Esc'],
];
const SOURCES: Array<[string, string, string]> = [
  ['Satellite imagery', 'Esri, Maxar, Earthstar Geographics', 'https://www.arcgis.com/home/item.html?id=10df2279f9684e4a9f6a7f08febac2a9'],
  ['Roads, places, building outlines', '© OpenStreetMap contributors, ODbL', 'https://www.openstreetmap.org/copyright'],
  ['More buildings and places', 'Overture Maps Foundation', 'https://docs.overturemaps.org/attribution/'],
  ['Building outlines and heights', 'Google Open Buildings and 2.5D Temporal, CC BY 4.0', 'https://sites.research.google/gr/open-buildings/'],
  ['Building outlines', 'Microsoft Global ML Building Footprints, ODbL', 'https://github.com/microsoft/GlobalMLBuildingFootprints'],
  ['Tree cover and height', 'Meta and World Resources Institute, CC BY 4.0', 'https://registry.opendata.aws/dataforgood-fb-forests/'],
  ['Terrain', 'Copernicus DEM GLO-30, © DLR and Airbus, provided by the EU and ESA', 'https://dataspace.copernicus.eu/'],
  ['Texts and photos', 'Wikipedia and Wikimedia Commons, credited on each card', 'https://commons.wikimedia.org/'],
  ['Weather', 'Open-Meteo, CC BY 4.0', 'https://open-meteo.com/'],
  ['Aircraft', 'adsb.lol and adsb.fi, ODbL', 'https://www.adsb.lol/'],
];
export function About({ stats, onClose }: { stats?: { buildings: number; trees: number }; onClose: () => void }) {
  return (
    <Dialog title="About this map" onClose={onClose}>
      <p style={{ marginTop: 10 }}>Goem is what Goa is called in Konkani. This map builds the state in 3D from open data{stats ? `: ${stats.buildings.toLocaleString('en-GB')} buildings and ${(stats.trees / 1e6).toFixed(1)} million trees` : ''}.</p>
      <h3>Getting around</h3>
      <ul className="ea-keys">{MOVES.map(([a, b]) => <li key={a}><span>{a}</span><span>{b}</span></li>)}</ul>
      <h3>What is measured and what is made up</h3>
      <ul>
        <li>Building outlines are real. Most heights are measured from satellite images by Google and are typically within one floor; the rest are estimates.</li>
        <li>Walls, windows and roof styles are generated. They do not show the real facade.</li>
        <li>Up close, ground and road surfaces are scans of similar materials, picked from the colour of the satellite photo. Night lights are generated.</li>
        <li>Trees stand where satellite canopy data shows trees, at about the measured height. The species is a guess.</li>
        <li>Aircraft are live when a signal is available. Trains, buses, ferries, ships and road traffic are simulated on real routes and are not live positions.</li>
        <li>Satellite photos can be a few years old, so new roads and buildings may be missing. Do not use this map for navigation.</li>
      </ul>
      <h3>Data</h3>
      <ul>{SOURCES.map(([a, b, u]) => <li key={a}>{a}: <a href={u} target="_blank" rel="noreferrer">{b}</a></li>)}</ul>
    </Dialog>
  );
}

const ORDER = Array.from({ length: 32 }, (_, i) => i).sort((a, b) => ((a * 37) % 32) - ((b * 37) % 32));
export function Loading({ p, out }: { p: number; out: boolean }) {
  const n = Math.round(p * 32);
  return (
    <div className={`ea-load${out ? ' out' : ''}`} role="progressbar" aria-label="Loading the map" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p * 100)}>
      <div className="ea-wall" aria-hidden>{ORDER.map((o, i) => <Tile key={i} className={o < n ? 'set' : ''} />)}</div>
      <div><h1>Goem</h1><p>{p < 0.3 ? 'Fetching the shape of the land' : p < 0.75 ? 'Raising hills and rivers' : 'Placing buildings and trees'}</p></div>
    </div>
  );
}
const FAIL: Record<FailKind, [string, string, string]> = {
  webgl: ['Your browser can’t show 3D', 'This map needs WebGL 2. Turn on hardware acceleration in your browser settings, or open the page in a current version of Chrome, Edge, Firefox or Safari.', 'Try again'],
  data: ['The map didn’t load', 'Some map files could not be fetched. Check your connection, then try again.', 'Try again'],
  lost: ['The graphics stopped', 'Your device reset its graphics. Your place on the map is saved.', 'Restore the map'],
};
export function Failed({ kind, onRetry }: { kind: FailKind; onRetry: () => void }) {
  const [h, t, b] = FAIL[kind];
  return <div className="ea-load" role="alert"><div><h1>{h}</h1><p>{t}</p><button className="ea-btn go" style={{ color: '#fff' }} onClick={onRetry}>{b}</button></div></div>;
}
