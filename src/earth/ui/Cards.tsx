import { useEffect, useState } from 'react';
import type { Place, WikiInfo } from '../places';
import type { VehicleInfo } from './vehicleApi';
import { Icon } from './icons';
import { colorOf, labelOf } from './look';
import { vehicleLook, type Session } from './session';

const web = (u: string): string | null => { try { const x = new URL(/^https?:\/\//i.test(u) ? u : `https://${u}`); return /^https?:$/.test(x.protocol) ? x.href : null; } catch { return null; } };
const host = (u: string): string => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return 'Website'; } };
const hours = (h: string): string => (h.trim() === '24/7' ? 'Open all day, every day' : h.replace(/;\s*/g, '\n').replace(/\boff\b/g, 'closed'));
const cap = (s: string): string => s.replace(/[_;]+/g, ' ').replace(/^./, (c) => c.toUpperCase());

export function PlaceCard({ session, place, spinning, onSpin, onShare, onClose }: { session: Session; place: Place; spinning: boolean; onSpin: () => void; onShare: () => void; onClose: () => void }) {
  const [wiki, setWiki] = useState<WikiInfo | null>(null), [broken, setBroken] = useState(false);
  useEffect(() => {
    let off = false; setWiki(null); setBroken(false);
    session.places?.wiki(place).then((w) => { if (!off) setWiki(w); }).catch(() => {});
    return () => { off = true; };
  }, [place, session]);
  const d = place.d, img = broken ? undefined : wiki?.img, site = d?.web ? web(d.web) : null, source = wiki ? (/wikidata/.test(wiki.u) ? 'Wikidata' : 'Wikipedia') : '';
  return (
    <section className={`ea-panel ea-card${img ? ' photo' : ''}`} aria-label={place.name}>
      <button className="ea-ico ea-close" aria-label="Close" onClick={onClose}><Icon n="close" /></button>
      {img && (
        <figure>
          <img src={img.src} alt={`Photo of ${place.name}`} width={img.w} height={img.h} referrerPolicy="no-referrer" onError={() => setBroken(true)} />
        </figure>
      )}
      {img && <figcaption>Photo: <a href={img.page} target="_blank" rel="noreferrer">{img.by}</a>, {img.licu ? <a href={img.licu} target="_blank" rel="noreferrer">{img.lic}</a> : img.lic}</figcaption>}
      <div className="ea-body">
        <h2>{place.name}</h2>
        <p className="ea-kind"><span style={{ color: colorOf(place.cat) }}><Icon n={place.cat} s={16} /></span>{labelOf(place.cat)}{d?.town ? ` in ${d.town}` : ''}{wiki?.y ? `, since ${wiki.y}` : ''}</p>
        <div className="ea-acts">
          <button className="ea-btn go" onClick={() => session.frame(place)}><Icon n="target" s={18} />Go there</button>
          <button className="ea-btn" aria-pressed={spinning} onClick={onSpin}><Icon n={spinning ? 'pause' : 'orbit'} s={18} />{spinning ? 'Stop' : 'Fly around'}</button>
          <button className="ea-btn" onClick={onShare}><Icon n="link" s={18} />Share</button>
        </div>
        {(wiki?.x || d?.desc) && <p className="ea-text">{wiki?.x || d?.desc}</p>}
        {wiki && <p className="ea-note">From <a href={wiki.u} target="_blank" rel="noreferrer">{source}</a>{source === 'Wikipedia' ? ', CC BY-SA 4.0' : ''}</p>}
        <dl className="ea-facts">
          {d?.addr && <div><dt>Address</dt><dd>{d.addr}</dd></div>}
          {d?.hours && <div><dt>Hours</dt><dd style={{ whiteSpace: 'pre-line' }}>{hours(d.hours)}</dd></div>}
          {d?.tel && <div><dt>Phone</dt><dd><a href={`tel:${d.tel.split(/[;,/]/)[0].replace(/[^\d+]/g, '')}`}>{d.tel.replace(/;/g, ', ')}</a></dd></div>}
          {site && <div><dt>Website</dt><dd><a href={site} target="_blank" rel="noreferrer nofollow">{host(site)}</a></dd></div>}
          {d?.cuisine && <div><dt>Cuisine</dt><dd>{cap(String(d.cuisine))}</dd></div>}
          {d?.stars && <div><dt>Rating</dt><dd>{d.stars} star hotel</dd></div>}
          {(d?.ele || (!['beach', 'ferry', 'bridge'].includes(place.cat) && session.earth.hf.at(place.x, place.z) > 3)) && <div><dt>Height</dt><dd>{d?.ele ? `${d.ele} m above sea level` : `about ${Math.round(session.earth.hf.at(place.x, place.z))} m above sea level`}</dd></div>}
          <div><dt>Position</dt><dd>{place.lat.toFixed(5)}, {place.lon.toFixed(5)}</dd></div>
        </dl>
      </div>
    </section>
  );
}

const KIND: Record<VehicleInfo['kind'], string> = { plane: 'Aircraft', train: 'Train', bus: 'Bus', ferry: 'Ferry', ship: 'Ship' };
const WIND = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
export function VehicleCard({ session, id, onClose }: { session: Session; id: string; onClose: () => void }) {
  const [v, setV] = useState<VehicleInfo | null>(() => session.vehicles?.get(id) ?? null), [riding, setRiding] = useState(session.following === id);
  useEffect(() => {
    const read = () => { setV(session.vehicles?.get(id) ?? null); setRiding(session.following === id); };
    read(); const t = window.setInterval(read, 500);
    return () => window.clearInterval(t);
  }, [id, session]);
  const icon = v ? vehicleLook(v.kind)[0] : 'place';
  if (!v) return (
    <section className="ea-panel ea-card" aria-label="Vehicle">
      <button className="ea-ico ea-close" aria-label="Close" onClick={onClose}><Icon n="close" /></button>
      <div className="ea-body"><h2>Out of range</h2><p className="ea-text">This one has left the map, or its signal was lost.</p></div>
    </section>
  );
  return (
    <section className="ea-panel ea-card" aria-label={v.title}>
      <button className="ea-ico ea-close" aria-label="Close" onClick={onClose}><Icon n="close" /></button>
      <div className="ea-body">
        <h2>{v.title}</h2>
        <p className="ea-kind"><Icon n={icon} s={16} />{KIND[v.kind]}{v.code && v.code !== v.title ? ` ${v.code}` : ''}<span className={`ea-tag${v.live ? ' live' : ''}`}>{v.live ? 'Live position' : 'Simulated on real route'}</span></p>
        <dl className="ea-nums">
          <div><dt>Speed</dt><dd>{Math.round(v.speedKmh)} <small>km/h</small></dd></div>
          <div><dt>{v.altM != null ? 'Altitude' : 'Next'}</dt><dd>{v.altM != null ? <>{Math.round(v.altM).toLocaleString('en-GB')} <small>m</small></> : <small style={{ whiteSpace: 'normal' }}>{v.next ?? 'Not known'}</small>}</dd></div>
          <div><dt>Heading</dt><dd><small>{WIND[Math.round((((v.headingDeg % 360) + 360) % 360) / 45) % 8]}</small></dd></div>
        </dl>
        <div className="ea-acts">
          <button className={`ea-btn${riding ? '' : ' go'}`} aria-pressed={riding} onClick={() => { session.ride(riding ? null : id); setRiding(!riding); }}><Icon n={riding ? 'pause' : 'play'} s={18} />{riding ? 'Stop riding' : 'Ride along'}</button>
        </div>
        {(v.from || v.to) && <dl className="ea-facts">{v.from && <div><dt>From</dt><dd>{v.from}</dd></div>}{v.to && <div><dt>To</dt><dd>{v.to}</dd></div>}</dl>}
        {v.note && <p className="ea-note">{v.note}</p>}
      </div>
    </section>
  );
}
