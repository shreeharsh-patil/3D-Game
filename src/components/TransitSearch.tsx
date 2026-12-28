import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { MapPin, Route, Search, TrainFront, X } from 'lucide-react';
import { TRANSIT_MODE_COLORS, type SearchEntry } from '../types/transit';

export interface TransitSearchProps {
  entries: SearchEntry[];
  onSelect: (entry: SearchEntry) => void;
  onFocusRefresh?: () => void;
}

interface SearchGroup {
  key: string;
  title: string;
  items: SearchEntry[];
}

function isLightTextNeeded(hex: string): boolean {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 <= 0.55;
}

function scoreEntry(entry: SearchEntry, q: string): number {
  const label = entry.label.toLowerCase();
  const sub = entry.sublabel.toLowerCase();
  if (label === q) return 100;
  if (label.startsWith(q)) return 85;
  if (sub.startsWith(q)) return 70;
  if (label.includes(q)) return 55;
  if (sub.includes(q)) return 35;
  return -1;
}

export function TransitSearch({
  entries,
  onSelect,
  onFocusRefresh,
}: TransitSearchProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  const groups = useMemo<SearchGroup[]>(() => {
    const q = query.trim().toLowerCase();

    const pool = q
      ? entries
          .map((entry) => ({ entry, score: scoreEntry(entry, q) }))
          .filter((item) => item.score >= 0)
          .sort((a, b) => b.score - a.score)
          .map((item) => item.entry)
      : entries;

    const vehicles = pool.filter((e) => e.kind === 'vehicle').slice(0, q ? 6 : 5);
    const stations = pool.filter((e) => e.kind === 'station').slice(0, q ? 5 : 4);
    const routesAndPlaces = pool
      .filter((e) => e.kind === 'route' || e.kind === 'place')
      .slice(0, q ? 5 : 4);

    const out: SearchGroup[] = [];
    if (vehicles.length > 0) {
      out.push({ key: 'vehicles', title: 'Live Vehicles', items: vehicles });
    }
    if (stations.length > 0) {
      out.push({
        key: 'stations',
        title: 'Stations & Terminals',
        items: stations,
      });
    }
    if (routesAndPlaces.length > 0) {
      out.push({
        key: 'places',
        title: 'Routes & Landmarks',
        items: routesAndPlaces,
      });
    }
    return out;
  }, [entries, query]);

  const flatItems = useMemo(
    () => groups.flatMap((group) => group.items),
    [groups],
  );

  useEffect(() => {
    setActiveIndex(0);
  }, [query, open]);

  // Global "/" shortcut focuses search unless already typing in an input.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target?.isContentEditable
      ) {
        return;
      }
      e.preventDefault();
      onFocusRefresh?.();
      inputRef.current?.focus();
      setOpen(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onFocusRefresh]);

  // Close dropdown on outside click.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  const commit = (entry: SearchEntry) => {
    onSelect(entry);
    setQuery('');
    setOpen(false);
    inputRef.current?.blur();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      if (flatItems.length > 0) {
        setActiveIndex((prev) => (prev + 1) % flatItems.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setOpen(true);
      if (flatItems.length > 0) {
        setActiveIndex((prev) => (prev - 1 + flatItems.length) % flatItems.length);
      }
    } else if (e.key === 'Enter') {
      if (flatItems.length > 0) {
        e.preventDefault();
        commit(flatItems[Math.min(activeIndex, flatItems.length - 1)]);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setQuery('');
      setOpen(false);
      inputRef.current?.blur();
    }
  };

  let runningIndex = 0;

  return (
    <div ref={rootRef} className={`ovnl-search${open ? ' is-open' : ''}`}>
      <div className="ovnl-search-bar">
        <Search size={15} className="ovnl-search-icon" aria-hidden="true" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          placeholder="Search station, stop, bus, ferry or flight"
          aria-label="Search Goa stations, stops, vehicles, routes, or landmarks"
          aria-expanded={open}
          aria-controls="ovnl-search-listbox"
          autoComplete="off"
          spellCheck={false}
          onFocus={() => {
            onFocusRefresh?.();
            setOpen(true);
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onKeyDown={handleKeyDown}
        />
        {query ? (
          <button
            type="button"
            className="ovnl-search-clear"
            aria-label="Clear search"
            onClick={() => {
              setQuery('');
              inputRef.current?.focus();
            }}
          >
            <X size={13} />
          </button>
        ) : (
          <kbd aria-hidden="true">/</kbd>
        )}
      </div>

      {open ? (
        <div
          id="ovnl-search-listbox"
          className="ovnl-search-drop"
          role="listbox"
          aria-label="Search results"
        >
          {groups.length === 0 ? (
            <div className="ovnl-search-empty">
              No matches for &ldquo;{query.trim()}&rdquo;
            </div>
          ) : (
            groups.map((group) => (
              <div key={group.key}>
                <div className="ovnl-search-group">{group.title}</div>
                {group.items.map((entry) => {
                  const idx = runningIndex++;
                  const isActive = idx === activeIndex;
                  const modeColor = entry.mode
                    ? TRANSIT_MODE_COLORS[entry.mode]
                    : '#ffc917';
                  const lightText = isLightTextNeeded(modeColor);
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      className={`ovnl-search-item${isActive ? ' is-active' : ''}`}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => commit(entry)}
                    >
                      {entry.kind === 'vehicle' ? (
                        <span
                          className={`ovnl-badge${lightText ? ' is-light-text' : ''}`}
                          data-mode={entry.mode}
                          style={{ '--c': modeColor } as CSSProperties}
                        >
                          {entry.label}
                        </span>
                      ) : (
                        <span className="ovnl-search-kind" aria-hidden="true">
                          {entry.kind === 'station' ? (
                            <TrainFront size={13} />
                          ) : entry.kind === 'route' ? (
                            <Route size={13} />
                          ) : (
                            <MapPin size={13} />
                          )}
                        </span>
                      )}
                      <span className="ovnl-search-item-main">
                        <span className="ovnl-search-item-label">
                          {entry.kind === 'vehicle' ? entry.sublabel : entry.label}
                        </span>
                        {entry.kind !== 'vehicle' && entry.sublabel ? (
                          <span className="ovnl-search-item-sub">
                            {entry.sublabel}
                          </span>
                        ) : null}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}
