import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { Place } from '../places';
import { Icon, Tile } from './icons';
import { colorOf, GROUPS, km, labelOf } from './look';
import type { Session } from './session';

export function Search({ session, group, onGroup, onPick, onOpen, quiet }: { session: Session; group: string | null; onGroup: (g: string | null) => void; onPick: (p: Place) => void; onOpen: () => void; quiet: boolean }) {
  const [q, setQ] = useState(''), [open, setOpen] = useState(false), [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const key = (e: globalThis.KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) { e.preventDefault(); input.current?.focus(); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  const places = session.places;
  const rows = useMemo(() => {
    if (!places || !open) return [];
    if (q.trim()) return places.search(q, 12);
    const g = GROUPS.find((x) => x.id === group);
    if (!g) return [];
    // Nearby first, with well-known places allowed to outrank slightly closer ones
    const c = session.earth.controls.goal;
    return places.all.filter((p) => g.cats.includes(p.cat)).map((p) => ({ p, s: Math.hypot(p.x - c.x, p.z - c.z) / 1000 - p.rank * 0.45 })).sort((a, b) => a.s - b.s).slice(0, 30).map((r) => r.p);
  }, [q, group, open, places, session]);
  useEffect(() => setAt(0), [q, group]);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [at]);
  const pick = (p: Place) => { setOpen(false); setQ(''); input.current?.blur(); onPick(p); };
  const keys = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setAt((i) => Math.min(rows.length - 1, i + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((i) => Math.max(0, i - 1)); }
    else if (e.key === 'Enter' && rows[at]) pick(rows[at]);
    else if (e.key === 'Escape') { e.stopPropagation(); if (q) setQ(''); else { setOpen(false); input.current?.blur(); } }
  };
  const c = session.earth.controls?.goal, showing = open && (!!q.trim() || !!group);
  return (
    <>
      <div className="ea-panel ea-search" role="search">
        <Tile className="ea-mark" ground="var(--lime)" />
        <input ref={input} type="search" value={q} placeholder="Search Goa" aria-label="Search places in Goa" autoComplete="off" spellCheck={false} enterKeyHint="search"
          role="combobox" aria-expanded={showing} aria-controls="ea-results" aria-activedescendant={showing && rows[at] ? `ea-r${rows[at].id}` : undefined}
          onFocus={() => { setOpen(true); onOpen(); }} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onKeyDown={keys} />
        {q || showing ? <button className="ea-ico" aria-label="Clear search" onClick={() => { setQ(''); setOpen(false); }}><Icon n="close" /></button> : <kbd className="ea-kbd" aria-hidden>/</kbd>}
      </div>
      {!quiet && !q && (
        <div className="ea-chips" role="group" aria-label="Show one kind of place">
          {GROUPS.map((g) => (
            <button key={g.id} className="ea-chip" aria-pressed={group === g.id} onClick={() => { const on = group === g.id ? null : g.id; onGroup(on); setOpen(!!on); if (on) onOpen(); }}><Icon n={g.icon} s={17} />{g.label}</button>
          ))}
        </div>
      )}
      {showing && (
        <div className="ea-panel ea-results" id="ea-results" role="listbox" aria-label="Places" ref={list}>
          {!places && <p className="ea-empty">The place list is not available right now. You can still explore the map.</p>}
          {places && rows.length === 0 && <p className="ea-empty">Nothing in Goa matches “{q.trim()}”. Try a village, beach or landmark.</p>}
          {rows.map((p, i) => (
            <button key={p.id} id={`ea-r${p.id}`} className="ea-row" role="option" aria-selected={i === at} tabIndex={-1} onClick={() => pick(p)}>
              <span className="ea-badge" style={{ background: colorOf(p.cat) }}><Icon n={p.cat} s={18} /></span>
              <span><b>{p.name}</b><small>{labelOf(p.cat)}{p.d?.town ? `, ${p.d.town}` : ''}</small></span>
              {c && <time>{km(Math.hypot(p.x - c.x, p.z - c.z))}</time>}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
