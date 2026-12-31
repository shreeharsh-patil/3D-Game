import { useCallback, useEffect, useRef, useState } from 'react';
import type { View } from '../controls';
import type { TimeMode } from '../engine';
import { toLonLat } from '../geo';
import type { Place } from '../places';
import { PlaceCard, VehicleCard } from './Cards';
import { About, Failed, Loading } from './Dialogs';
import { Icon } from './icons';
import { Search } from './Search';
import { DEFAULT_LAYERS, hasWebGL2, Session, small, type FailKind, type LayerPrefs, type Selection, type Status } from './session';
import { TOUR } from './tour';
import { useWeather } from './weather';

type Quality = 'auto' | 'low' | 'medium' | 'high';
type Sky = 'live' | 'clear';
const LEVEL: Record<Quality, 'auto' | number> = { auto: 'auto', low: 1, medium: 3, high: 6 };
const TIMES: Array<[TimeMode, string]> = [['live', 'Now'], ['morning', 'Morning'], ['noon', 'Noon'], ['golden', 'Golden'], ['night', 'Night']];
const LAYERS: Array<[keyof LayerPrefs, string]> = [['buildings', 'Buildings'], ['trees', 'Trees'], ['roads', 'Road markings'], ['labels', 'Place names'], ['vehicles', 'Aircraft, trains, buses and boats'], ['traffic', 'Road traffic']];

interface Prefs { layers: LayerPrefs; quality: Quality; sky: Sky }
function readPrefs(): Prefs {
  const base: Prefs = { layers: DEFAULT_LAYERS, quality: 'auto', sky: 'live' };
  try { const p = JSON.parse(localStorage.getItem('goem') ?? '{}'); return { layers: { ...base.layers, ...p.layers }, quality: p.quality in LEVEL ? p.quality : 'auto', sky: p.sky === 'clear' ? 'clear' : 'live' }; } catch { return base; }
}

/** Opens on the real time by day; after dark the map starts in morning light, with Now one tap away. */
const firstTime = (): TimeMode => { const h = new Date(Date.now() + 19800000), t = h.getUTCHours() + h.getUTCMinutes() / 60; return t >= 6.8 && t < 18.2 ? 'live' : 'morning'; };

export function EarthApp({ onDrive }: { onDrive: () => void }) {
  const host = useRef<HTMLDivElement>(null), needle = useRef<HTMLDivElement>(null), keep = useRef<View | null>(null), stopTimer = useRef(0);
  const [session, setSession] = useState<Session | null>(null), [run, setRun] = useState(0), [ready, setReady] = useState(false), [progress, setProgress] = useState(0), [fail, setFail] = useState<FailKind | null>(null);
  const [sel, setSel] = useState<Selection>(null), [group, setGroup] = useState<string | null>(null), [st, setSt] = useState<Status>({ bearing: 0, pitch: 60, dark: false, busy: false, following: null });
  const [menu, setMenu] = useState(false), [about, setAbout] = useState(false), [toast, setToast] = useState(''), [spinning, setSpinning] = useState(false), [turn, setTurn] = useState(false), [stop, setStop] = useState<number | null>(null), [paused, setPaused] = useState(false);
  const [time, setTime] = useState<TimeMode>(firstTime), [prefs, setPrefs] = useState<Prefs>(readPrefs);
  const wx = useWeather();
  const e = session?.earth;

  useEffect(() => {
    if (!hasWebGL2()) { setFail('webgl'); return; }
    let s: Session;
    try { s = new Session(host.current!); } catch (err) { console.warn(err); setFail('webgl'); return; }
    setReady(false); setProgress(0); setFail(null); setSel(null); setStop(null);
    s.onFail = (k) => { keep.current = s.view; setFail(k); };
    s.onStatus = (n) => setSt((o) => (Object.keys(n) as Array<keyof Status>).every((k) => o[k] === n[k]) ? o : n);
    s.onSelect = (x) => { setSel(x); setSpinning(false); if (x) setMenu(false); };
    s.onUser = () => { setSpinning(false); setStop(null); };
    s.start(keep.current, (p) => { if (!s.dead) setProgress((o) => Math.max(o, p)); })
      .then(() => { if (!s.dead) { setSession(s); setReady(true); } })
      .catch((err) => { if (!s.dead) { console.warn('Map data is not available', err); setFail('data'); } });
    return () => { s.dispose(); setSession(null); };
  }, [run]);

  useEffect(() => { if (!session) return; session.setLayers(prefs.layers); }, [session, prefs.layers]);
  useEffect(() => { session?.earth.setQuality(LEVEL[prefs.quality]); }, [session, prefs.quality]);
  useEffect(() => { try { localStorage.setItem('goem', JSON.stringify(prefs)); } catch { /* private mode */ } }, [prefs]);
  useEffect(() => {
    if (!e) return;
    const live = prefs.sky === 'live' && time === 'live' && wx;
    e.timeMode = time; e.cloud = live ? wx.cloud : 0.15; e.rain = live ? wx.rain : 0; e.refreshSky(true);
  }, [e, time, prefs.sky, wx]);
  useEffect(() => { if (e) e.controls.turnMode = turn; }, [e, turn]);
  useEffect(() => { if (!toast) return; const t = window.setTimeout(() => setToast(''), 3600); return () => window.clearTimeout(t); }, [toast]);

  // The loading wall fades out, then leaves the page
  const [wall, setWall] = useState(true);
  useEffect(() => { if (!ready) { setWall(true); return; } const t = window.setTimeout(() => setWall(false), 600); return () => window.clearTimeout(t); }, [ready]);
  // The compass follows the camera directly; it would be wasteful to render React for it
  useEffect(() => {
    if (!e) return;
    let id = 0, last = NaN;
    const tick = () => { id = requestAnimationFrame(tick); const b = e.controls.cur.bearing; if (b !== last && needle.current) { last = b; needle.current.style.transform = `rotate(${-b}deg)`; } };
    tick();
    return () => cancelAnimationFrame(id);
  }, [e]);

  const spin = useCallback(() => {
    if (!session) return;
    if (spinning) { session.spin(false); setSpinning(false); return; }
    if (sel?.type === 'place') { const p = sel.place, c = session.earth.controls.cur; if (Math.hypot(c.x - p.x, c.z - p.z) > c.dist * 0.6) session.frame(p, 1.6); }
    // A flight clears the spin, so start turning when it lands
    const go = () => { if (session.dead) return; if (session.earth.controls.flying) window.setTimeout(go, 120); else session.spin(true); };
    go(); setSpinning(true);
  }, [session, spinning, sel]);

  // ---- tour
  const endTour = useCallback(() => { setStop(null); setPaused(false); if (session) session.earth.controls.spin = 0; }, [session]);
  useEffect(() => {
    if (stop === null || !session) return;
    const s = TOUR[stop]; let off = false;
    session.fly(session.earth.viewAt(s.lon, s.lat, s.dist * (small() ? 1.25 : 1), s.pitch, s.bearing), undefined, () => { if (!off) session.earth.controls.spin = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 3.2; }, true);
    return () => { off = true; };
  }, [stop, session]);
  useEffect(() => {
    if (stop === null || paused) return;
    stopTimer.current = window.setTimeout(() => (stop + 1 < TOUR.length ? setStop(stop + 1) : endTour()), 13500);
    return () => window.clearTimeout(stopTimer.current);
  }, [stop, paused, endTour]);

  useEffect(() => {
    if (!session) return;
    const key = (ev: KeyboardEvent) => {
      if (/^(INPUT|TEXTAREA|SELECT)$/.test((ev.target as HTMLElement).tagName) || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (ev.key === 'Escape') { if (stop !== null) endTour(); else if (menu) setMenu(false); else session.select(null); }
      else if (ev.key.toLowerCase() === 'n') session.earth.controls.flyTo({ bearing: 0 }, 0.6);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [session, stop, menu, endTour]);

  const pick = (p: Place) => { setStop(null); session?.select({ type: 'place', place: p }); session?.frame(p); };
  const share = async () => {
    if (!session) return;
    const url = `${location.origin}${location.pathname}${session.viewHash}`, title = sel?.type === 'place' ? `${sel.place.name}, Goa` : 'Goa in 3D';
    if (small() && navigator.share) { try { await navigator.share({ title, url }); } catch { /* cancelled */ } return; }
    try { await navigator.clipboard.writeText(url); setToast('Link copied'); } catch { setToast('Copy the link from the address bar'); }
  };
  const locate = () => {
    if (!session) return;
    if (!navigator.geolocation) { setToast('This browser can’t share your location'); return; }
    setToast('Finding you…');
    navigator.geolocation.getCurrentPosition((g) => {
      if (session.dead) return;
      if (!session.inside(g.coords.latitude, g.coords.longitude)) { setToast('You are outside Goa, so there is nothing to show here'); return; }
      setToast(''); session.fly(session.earth.viewAt(g.coords.longitude, g.coords.latitude, 700, 58, session.earth.controls.cur.bearing));
    }, (er) => setToast(er.code === 1 ? 'Allow location access in your browser to use this' : 'Your location could not be found'), { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
  };
  const startTour = () => { session?.select(null); setMenu(false); setGroup(null); session?.setGroup(null); setPaused(false); setStop(0); };
  const top = st.pitch < 12, touring = stop !== null, sheet = touring || menu || !!sel;
  const pos = e?.controls ? toLonLat(e.controls.goal.x, e.controls.goal.z) : null;
  const wxLine = wx && <div className="ea-wx" title="Panaji, from Open-Meteo">{wx.temp}°C <small>{wx.text}</small></div>;
  const timePick = (
    <div className="ea-seg" role="radiogroup" aria-label="Time of day">
      {TIMES.map(([id, label]) => <button key={id} role="radio" aria-checked={time === id} aria-label={label} title={label} onClick={() => setTime(id)}><Icon n={id} s={17} /><span>{label}</span></button>)}
    </div>
  );

  return (
    <main className={`ea${sheet ? ' sheet' : ''}`} data-dark={st.dark}>
      <div className="ea-stage" ref={host} />
      {ready && session && (
        <>
          {st.busy && <div className="ea-busy" aria-hidden />}
          {!touring && (
            <div className="ea-side">
              <Search session={session} group={group} quiet={!!sel && !small()} onGroup={(g) => { setGroup(g); session.setGroup(g); }} onPick={pick} onOpen={() => { setMenu(false); if (small()) session.select(null); }} />
              {sel?.type === 'place' && <PlaceCard key={sel.place.id} session={session} place={sel.place} spinning={spinning} onSpin={spin} onShare={share} onClose={() => session.select(null)} />}
              {sel?.type === 'vehicle' && <VehicleCard key={sel.id} session={session} id={sel.id} onClose={() => session.select(null)} />}
            </div>
          )}
          {!touring && (
            <nav className="ea-panel ea-menu" aria-label="Map menu">
              <button onClick={startTour} aria-label="Tour"><Icon n="play" s={18} /><span>Tour</span></button>
              <button onClick={() => setMenu(!menu)} aria-expanded={menu} aria-label="Layers and settings"><Icon n="layers" s={18} /><span>Layers</span></button>
              <button onClick={onDrive} aria-label="Drive"><Icon n="car" s={18} /><span>Drive</span></button>
              <button onClick={() => setAbout(true)} aria-label="Help and about"><Icon n="info" s={18} /><span>About</span></button>
            </nav>
          )}
          {menu && !touring && (
            <section className="ea-panel ea-pop" aria-label="Layers and settings">
              <button className="ea-ico ea-close" aria-label="Close" onClick={() => setMenu(false)}><Icon n="close" /></button>
              <h2>Layers</h2>
              {LAYERS.filter(([k]) => session.vehicles || (k !== 'vehicles' && k !== 'traffic')).map(([k, label]) => <button key={k} className="ea-sw" role="switch" aria-checked={prefs.layers[k]} onClick={() => setPrefs({ ...prefs, layers: { ...prefs.layers, [k]: !prefs.layers[k] } })}>{label}<i aria-hidden /></button>)}
              {session.vehicles && <p className="ea-note">{session.aircraftNote} Trains, buses, boats and traffic are simulated.</p>}
              <div className="ea-only-small"><h3>Time of day</h3>{timePick}</div>
              <h3>Sky</h3>
              <div className="ea-seg" role="radiogroup" aria-label="Sky">{(['live', 'clear'] as Sky[]).map((k) => <button key={k} role="radio" aria-checked={prefs.sky === k} onClick={() => setPrefs({ ...prefs, sky: k })}>{k === 'live' ? 'Live weather' : 'Clear'}</button>)}</div>
              <p className="ea-note">{wx ? `Panaji now: ${wx.temp}°C, ${wx.text.toLowerCase()}, wind ${wx.wind} km/h.` : 'Weather is not available right now.'}{time !== 'live' && prefs.sky === 'live' ? ' Live weather shows when the time is set to Now.' : ''}</p>
              <h3>Detail</h3>
              <div className="ea-seg" role="radiogroup" aria-label="Detail">{(Object.keys(LEVEL) as Quality[]).map((k) => <button key={k} role="radio" aria-checked={prefs.quality === k} onClick={() => setPrefs({ ...prefs, quality: k })}>{k[0].toUpperCase() + k.slice(1)}</button>)}</div>
              <p className="ea-note">Auto adjusts to keep movement smooth on this device.</p>
            </section>
          )}
          {!touring && <div className="ea-panel ea-sky">{timePick}{wxLine}</div>}
          {!touring && (
            <div className="ea-cam">
              <button className="ea-compass" aria-label={`Facing ${st.bearing} degrees. Turn to north`} title="Face north" onClick={() => e!.controls.flyTo({ bearing: 0 }, 0.6)}>
                <div ref={needle}><svg width="44" height="44" viewBox="0 0 44 44" aria-hidden><path d="M22 5l6 17H16z" fill="var(--laterite)" /><path d="M22 39l6-17H16z" fill="var(--ink-2)" /><circle cx="22" cy="22" r="2.6" fill="var(--lime)" /></svg></div>
              </button>
              <div className="ea-panel ea-stack">
                <button className="ea-ico" aria-label={top ? 'Tilt to 3D view' : 'Look straight down'} title={top ? '3D view' : 'Top view'} onClick={() => e!.controls.flyTo({ pitch: top ? 64 : 0 }, 0.8)}><b>{top ? '3D' : '2D'}</b></button>
                <button className="ea-ico" aria-pressed={turn} aria-label="Drag to turn instead of move" title="Drag to turn" onClick={() => setTurn(!turn)}><Icon n="turn" /></button>
                <button className="ea-ico" aria-label="Show my location" title="My location" onClick={locate}><Icon n="locate" /></button>
              </div>
              <div className="ea-panel ea-stack ea-zoom">
                <button className="ea-ico" aria-label="Zoom in" title="Zoom in" onClick={() => e!.controls.flyTo({ dist: e!.controls.goal.dist * 0.55 }, 0.4)}><Icon n="plus" /></button>
                <button className="ea-ico" aria-label="Zoom out" title="Zoom out" onClick={() => e!.controls.flyTo({ dist: e!.controls.goal.dist * 1.8 }, 0.4)}><Icon n="minus" /></button>
              </div>
            </div>
          )}
          {touring && (
            <section className="ea-panel ea-cap" aria-label="Tour">
              <div aria-live="polite"><h2>{TOUR[stop].title}</h2><p>{TOUR[stop].text}</p></div>
              <footer>
                <span>{stop + 1} of {TOUR.length}</span>
                <button className="ea-ico" aria-label="Previous stop" disabled={stop === 0} onClick={() => setStop(Math.max(0, stop - 1))}><Icon n="prev" /></button>
                <button className="ea-ico" aria-label={paused ? 'Continue' : 'Pause'} onClick={() => setPaused(!paused)}><Icon n={paused ? 'play' : 'pause'} /></button>
                <button className="ea-ico" aria-label="Next stop" onClick={() => (stop + 1 < TOUR.length ? setStop(stop + 1) : endTour())}><Icon n="next" /></button>
                <button className="ea-btn" onClick={endTour}>Stop</button>
              </footer>
            </section>
          )}
          <footer className="ea-attr"><span>Imagery © Esri, Maxar, Earthstar Geographics. Map © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>, Overture Maps, Google, Microsoft, Meta. <button onClick={() => setAbout(true)}>All sources</button></span>{pos && <span>{pos.lat.toFixed(4)}, {pos.lon.toFixed(4)}</span>}</footer>
          {about && <About stats={e?.index?.stats} onClose={() => setAbout(false)} />}
          {toast && <div className="ea-toast" role="status">{toast}</div>}
        </>
      )}
      {!fail && wall && <Loading p={progress} out={ready} />}
      {fail && <Failed kind={fail} onRetry={() => { setFail(null); setRun((n) => n + 1); }} />}
    </main>
  );
}
