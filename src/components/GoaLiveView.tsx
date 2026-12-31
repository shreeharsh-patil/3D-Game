import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import {
  AlertTriangle,
  Bike,
  CarFront,
  CloudRain,
  Crosshair,
  Eye,
  EyeOff,
  Info,
  Map as MapIcon,
  Maximize2,
  MonitorPlay,
  Moon,
  SlidersHorizontal,
  Sun,
  Sunrise,
  Sunset,
  X,
} from 'lucide-react';
import type { ActiveTab } from '../types/goa';
import {
  DEFAULT_LAYER_PREFS,
  DEFAULT_TRANSIT_FILTERS,
  TRANSIT_MODE_COLORS,
  type ColorByMode,
  type FollowCameraMode,
  type LiveTimeMode,
  type LiveTransitSnapshot,
  type LiveVehicle,
  type SearchEntry,
  type TransitLayerPrefs,
  type TransitMode,
} from '../types/transit';
import {
  GoaLiveEngine,
  type ProjectedBadges,
} from '../game/GoaLiveEngine';
import { CameraPad } from './CameraPad';
import { TransitLegend } from './TransitLegend';
import { TransitSearch } from './TransitSearch';
import { VehicleInspector } from './VehicleInspector';
import '../styles/ovnl.css';

export interface GoaLiveViewProps {
  onSwitchTab: (tab: ActiveTab) => void;
  active: boolean;
}

const HELLO_DISMISSED_KEY = 'goa_live_hello_dismissed';

const EMPTY_BADGES: ProjectedBadges = {
  vehicles: [],
  hubs: [],
  stations: [],
};

const EMPTY_COUNTS: Record<TransitMode, number> = {
  train: 0,
  bus: 0,
  ferry: 0,
  ship: 0,
  plane: 0,
  road: 0,
  emergency: 0,
};

const TIME_MODES: Array<{
  id: LiveTimeMode;
  label: string;
  icon: typeof Sun;
}> = [
  { id: 'live', label: 'Live', icon: Sun },
  { id: 'day', label: 'Day', icon: Sun },
  { id: 'dawn', label: 'Dawn', icon: Sunrise },
  { id: 'sunset', label: 'Sunset', icon: Sunset },
  { id: 'night', label: 'Night', icon: Moon },
];

function isLightTextNeeded(hex: string): boolean {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 <= 0.55;
}

function getVehicleDisplayColor(
  vehicle: LiveVehicle,
  colorBy: ColorByMode,
): string {
  if (colorBy === 'delay') {
    if (vehicle.delayMin <= 0) return '#7fd8a8';
    if (vehicle.delayMin < 5) return '#ffc65c';
    return '#ff8a6b';
  }
  return vehicle.color || TRANSIT_MODE_COLORS[vehicle.mode];
}

function computeNightFactor(timeMode: LiveTimeMode): number {
  if (timeMode === 'night') return 0.92;
  if (timeMode === 'sunset') return 0.58;
  if (timeMode === 'dawn') return 0.45;
  if (timeMode === 'day') return 0.05;
  const now = new Date();
  const istMinutes = (now.getUTCHours() * 60 + now.getUTCMinutes() + 330) % 1440;
  const hour = istMinutes / 60;
  if (hour >= 19 || hour < 5.5) return 0.88;
  if (hour >= 17 || hour < 7) return 0.52;
  return 0.08;
}

export function GoaLiveView({ onSwitchTab, active }: GoaLiveViewProps) {
  const mapRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<GoaLiveEngine | null>(null);
  const topControlsRef = useRef<HTMLDivElement | null>(null);
  const alertsWrapRef = useRef<HTMLDivElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const turnDragRef = useRef<{ active: boolean; x: number; y: number }>({
    active: false,
    x: 0,
    y: 0,
  });

  const [ready, setReady] = useState(false);
  const [engineError, setEngineError] = useState<string | null>(null);

  const [filters, setFilters] = useState<Record<TransitMode, boolean>>(
    () => ({ ...DEFAULT_TRANSIT_FILTERS }),
  );
  const [prefs, setPrefs] = useState<TransitLayerPrefs>(
    () => ({ ...DEFAULT_LAYER_PREFS }),
  );
  const [followCamera, setFollowCamera] = useState<FollowCameraMode>('behind');

  const [snapshot, setSnapshot] = useState<LiveTransitSnapshot | null>(null);
  const [badges, setBadges] = useState<ProjectedBadges>(EMPTY_BADGES);
  const [searchEntries, setSearchEntries] = useState<SearchEntry[]>([]);

  const [helloOpen, setHelloOpen] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(HELLO_DISMISSED_KEY) !== '1';
    } catch {
      return true;
    }
  });

  const [timeMenuOpen, setTimeMenuOpen] = useState(false);
  const [prefsMenuOpen, setPrefsMenuOpen] = useState(false);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const filtersRef = useRef<Record<TransitMode, boolean>>({
    ...DEFAULT_TRANSIT_FILTERS,
  });
  const prefsRef = useRef<TransitLayerPrefs>({ ...DEFAULT_LAYER_PREFS });
  filtersRef.current = filters;
  prefsRef.current = prefs;

  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 2400);
  }, []);

  const dismissHello = useCallback(() => {
    setHelloOpen(false);
    try {
      window.localStorage.setItem(HELLO_DISMISSED_KEY, '1');
    } catch {
      // Ignore storage quota / privacy mode errors.
    }
  }, []);

  const updatePrefs = useCallback((patch: Partial<TransitLayerPrefs>) => {
    const next = { ...prefsRef.current, ...patch };
    prefsRef.current = next;
    setPrefs(next);
    engineRef.current?.setLayerPrefs(patch);
  }, []);

  // Mount GoaLiveEngine once and dispose cleanly on unmount.
  useEffect(() => {
    const container = mapRef.current;
    if (!container) return;

    const engine = new GoaLiveEngine({
      container,
      initialFilters: DEFAULT_TRANSIT_FILTERS,
      initialPrefs: DEFAULT_LAYER_PREFS,
      onSnapshot: (nextSnap) => {
        setSnapshot(nextSnap);
      },
      onProjectedBadges: (nextBadges) => {
        setBadges(nextBadges);
      },
      onReady: () => {
        setReady(true);
        setSearchEntries(engine.getSearchEntries());
      },
      onError: (err) => {
        setEngineError(err.message || 'Unable to initialize live 3D map.');
      },
    });

    engineRef.current = engine;

    return () => {
      engine.dispose();
      engineRef.current = null;
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // Sync tab visibility so hidden tab pauses rendering and resumes cleanly.
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.setPaused(!active);
    if (active) {
      const raf = requestAnimationFrame(() => {
        engine.resize();
      });
      return () => cancelAnimationFrame(raf);
    }
  }, [active]);

  // Close popovers when clicking outside their containers.
  useEffect(() => {
    if (!timeMenuOpen && !prefsMenuOpen && !alertsOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!topControlsRef.current?.contains(target)) {
        setTimeMenuOpen(false);
        setPrefsMenuOpen(false);
      }
      if (!alertsWrapRef.current?.contains(target)) {
        setAlertsOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [timeMenuOpen, prefsMenuOpen, alertsOpen]);

  const refreshSearchEntries = useCallback(() => {
    if (!engineRef.current) return;
    setSearchEntries(engineRef.current.getSearchEntries());
  }, []);

  const handleFollowVehicle = useCallback(
    (id: string | null) => {
      engineRef.current?.followVehicle(id);
      if (id) {
        dismissHello();
        setAlertsOpen(false);
      }
    },
    [dismissHello],
  );

  const handleRideRandom = useCallback(
    (mode?: TransitMode) => {
      const id = engineRef.current?.rideRandom(mode) ?? null;
      if (id) {
        dismissHello();
        setAlertsOpen(false);
      } else {
        notify(
          mode ? `No active ${mode} right now` : 'Waiting for live vehicles…',
        );
      }
    },
    [dismissHello, notify],
  );

  const handleToggleMode = useCallback((mode: TransitMode) => {
    const prev = filtersRef.current;
    const next = { ...prev, [mode]: !prev[mode] };
    filtersRef.current = next;
    setFilters(next);
    engineRef.current?.setFilters(next);
  }, []);

  const handleSoloMode = useCallback((mode: TransitMode) => {
    const prev = filtersRef.current;
    const allModes = Object.keys(prev) as TransitMode[];
    const isAlreadySolo =
      prev[mode] && allModes.every((key) => key === mode || !prev[key]);
    const next = isAlreadySolo
      ? ({ ...DEFAULT_TRANSIT_FILTERS } as Record<TransitMode, boolean>)
      : (allModes.reduce(
          (acc, key) => {
            acc[key] = key === mode;
            return acc;
          },
          {} as Record<TransitMode, boolean>,
        ) as Record<TransitMode, boolean>);
    filtersRef.current = next;
    setFilters(next);
    engineRef.current?.setFilters(next);
  }, []);

  const handleSelectCamera = useCallback((mode: FollowCameraMode) => {
    setFollowCamera(mode);
    engineRef.current?.setFollowCamera(mode);
  }, []);

  const handleToggleTvMode = useCallback(() => {
    const prev = prefsRef.current;
    const nextTv = !prev.tvMode;
    const patch: Partial<TransitLayerPrefs> = {
      tvMode: nextTv,
      hideUi: nextTv ? false : prev.hideUi,
    };
    const next = { ...prev, ...patch };
    prefsRef.current = next;
    setPrefs(next);
    engineRef.current?.setLayerPrefs(patch);
    if (nextTv && !snapshot?.selectedVehicle) {
      engineRef.current?.rideRandom();
    }
    setPrefsMenuOpen(false);
    setTimeMenuOpen(false);
    setAlertsOpen(false);
  }, [snapshot?.selectedVehicle]);

  const handleSearchSelect = useCallback(
    (entry: SearchEntry) => {
      dismissHello();
      if (entry.kind === 'vehicle' && entry.vehicleId) {
        handleFollowVehicle(entry.vehicleId);
      } else {
        engineRef.current?.followVehicle(null);
        engineRef.current?.flyTo(
          entry.lat,
          entry.lon,
          entry.zoom ?? (entry.kind === 'station' ? 16.1 : 15.2),
          prefs.is3D ? 58 : 0,
        );
      }
    },
    [dismissHello, handleFollowVehicle, prefs.is3D],
  );

  // Global keyboard shortcuts when Live 3D tab is active.
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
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

      if (e.key === 'h' || e.key === 'H') {
        e.preventDefault();
        updatePrefs({ hideUi: !prefs.hideUi });
      } else if (e.key === '2') {
        e.preventDefault();
        engineRef.current?.set3D(false);
        updatePrefs({ is3D: false });
      } else if (e.key === '3') {
        e.preventDefault();
        engineRef.current?.set3D(true);
        updatePrefs({ is3D: true });
      } else if (e.key === 'Escape') {
        if (prefs.tvMode) {
          e.preventDefault();
          updatePrefs({ tvMode: false });
        } else if (aboutOpen) {
          setAboutOpen(false);
        } else if (alertsOpen || prefsMenuOpen || timeMenuOpen) {
          setAlertsOpen(false);
          setPrefsMenuOpen(false);
          setTimeMenuOpen(false);
        } else if (snapshot?.selectedVehicle) {
          engineRef.current?.followVehicle(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    active,
    aboutOpen,
    alertsOpen,
    prefs.hideUi,
    prefs.tvMode,
    prefsMenuOpen,
    snapshot?.selectedVehicle,
    timeMenuOpen,
    updatePrefs,
  ]);

  const hubLookup = useMemo(() => {
    const map = new Map<string, { lat: number; lon: number }>();
    for (const hub of snapshot?.rentalHubs ?? []) {
      map.set(hub.id, { lat: hub.lat, lon: hub.lon });
    }
    return map;
  }, [snapshot?.rentalHubs]);

  const stationLookup = useMemo(() => {
    const map = new Map<string, { lat: number; lon: number }>();
    for (const st of snapshot?.stations ?? []) {
      map.set(st.id, { lat: st.lat, lon: st.lon });
    }
    return map;
  }, [snapshot?.stations]);

  const selectedVehicle = snapshot?.selectedVehicle ?? null;
  const selectedColor = selectedVehicle
    ? getVehicleDisplayColor(selectedVehicle, prefs.colorBy)
    : '#ffc917';
  const nightFactor = useMemo(
    () => computeNightFactor(prefs.timeMode),
    [prefs.timeMode],
  );
  const alerts = snapshot?.alerts ?? [];
  const hasMajorAlert = alerts.some((a) => a.severity === 'major');
  const counts = snapshot?.counts ?? EMPTY_COUNTS;
  const totalVehicles = snapshot?.totalVehicles ?? 0;

  const ActiveTimeIcon = useMemo(() => {
    if (prefs.rain) return CloudRain;
    if (prefs.timeMode === 'night') return Moon;
    if (prefs.timeMode === 'sunset') return Sunset;
    if (prefs.timeMode === 'dawn') return Sunrise;
    if (prefs.timeMode === 'day') return Sun;
    if (nightFactor >= 0.8) return Moon;
    if (nightFactor >= 0.4) return Sunset;
    return Sun;
  }, [nightFactor, prefs.rain, prefs.timeMode]);

  const handleTurnOverlayDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (prefs.dragMode !== 'turn' || !selectedVehicle) return;
    if ((e.target as HTMLElement).closest('button')) return;
    turnDragRef.current = { active: true, x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleTurnOverlayMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!turnDragRef.current.active) return;
    const dx = e.clientX - turnDragRef.current.x;
    const dy = e.clientY - turnDragRef.current.y;
    turnDragRef.current.x = e.clientX;
    turnDragRef.current.y = e.clientY;
    engineRef.current?.orbitFollow(dx, dy);
  };

  const handleTurnOverlayUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!turnDragRef.current.active) return;
    turnDragRef.current.active = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if already released.
    }
  };

  const showPanel = Boolean(selectedVehicle && !prefs.tvMode);

  return (
    <div
      className={[
        'ovnl-root',
        !active ? 'is-inactive' : '',
        prefs.hideUi ? 'ui-hidden' : '',
        prefs.tvMode ? 'is-tv' : '',
        showPanel ? 'has-panel' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      data-ui={prefs.appearance}
    >
      {/* Full-viewport MapLibre + Three.js live 3D Goa canvas */}
      <div
        ref={mapRef}
        className={`ovnl-map${prefs.dragMode === 'turn' ? ' is-turn-mode' : ''}`}
        onPointerDown={handleTurnOverlayDown}
        onPointerMove={handleTurnOverlayMove}
        onPointerUp={handleTurnOverlayUp}
        onPointerCancel={handleTurnOverlayUp}
      />

      {/* Screen-space projected clickable badges for vehicles, hubs & stations */}
      {!prefs.hideUi && !prefs.tvMode ? (
        <div className="ovnl-badges-layer" aria-label="Map vehicle markers">
          {badges.stations.map((st) => (
            <button
              key={st.id}
              type="button"
              className={`ovnl-station-pin is-${st.kind}`}
              style={{
                transform: `translate3d(${st.x}px, ${st.y}px, 0) translate(-50%, -50%)`,
              }}
              onClick={() => {
                const coord = stationLookup.get(st.id);
                if (coord) {
                  engineRef.current?.followVehicle(null);
                  engineRef.current?.flyTo(coord.lat, coord.lon, 16.2, prefs.is3D ? 58 : 0);
                }
              }}
            >
              <span>{st.name}</span>
            </button>
          ))}

          {prefs.rentalHubs
            ? badges.hubs.map((hub) => (
                <button
                  key={hub.id}
                  type="button"
                  className="ovnl-hub-badge"
                  title={`${hub.name} — ${hub.count} rentals`}
                  style={{
                    transform: `translate3d(${hub.x}px, ${hub.y}px, 0) translate(-50%, -50%)`,
                  }}
                  onClick={() => {
                    const coord = hubLookup.get(hub.id);
                    if (coord) {
                      engineRef.current?.followVehicle(null);
                      engineRef.current?.flyTo(coord.lat, coord.lon, 16.4, prefs.is3D ? 58 : 0);
                    }
                  }}
                >
                  <Bike size={11} aria-hidden="true" />
                  <span>{hub.count}</span>
                </button>
              ))
            : null}

          {badges.vehicles.map((badge) => {
            const lightText = isLightTextNeeded(badge.color);
            return (
              <button
                key={badge.id}
                type="button"
                data-mode={badge.mode}
                aria-pressed={badge.selected}
                className={[
                  'ovnl-vbadge',
                  badge.selected ? 'is-selected' : '',
                  lightText ? 'is-light-text' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                style={
                  {
                    '--c': badge.color,
                    transform: `translate3d(${badge.x}px, ${badge.y}px, 0) translate(-50%, calc(-100% - 8px))`,
                  } as CSSProperties
                }
                title={`${badge.code} · ${Math.round(badge.speedKmh)} km/h${
                  badge.delayMin > 0 ? ` · +${badge.delayMin} min` : ' · On time'
                }`}
                onClick={() => handleFollowVehicle(badge.id)}
              >
                <span>{badge.code}</span>
                {badge.delayMin > 0 ? (
                  <span
                    className={`ovnl-vbadge-dot ${
                      badge.delayMin >= 5 ? 'is-vlate' : 'is-late'
                    }`}
                    aria-hidden="true"
                  />
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}

      {/* Pure CSS animated monsoon rain streaks overlay */}
      {prefs.rain ? <div className="ovnl-rain" aria-hidden="true" /> : null}

      {/* Loading / error status pill during boot */}
      {!ready && !engineError ? (
        <div className="ovnl-loading" role="status">
          <span className="ovnl-spinner" aria-hidden="true" />
          <span>Starting Goa Live 3D…</span>
        </div>
      ) : null}
      {engineError ? (
        <div className="ovnl-loading" role="alert" style={{ pointerEvents: 'auto' }}>
          <AlertTriangle size={15} />
          <span>{engineError}</span>
        </div>
      ) : null}

      {/* Top-left brand, search & primary navigation bar */}
      <header id="top" className="ovnl-top">
        <button
          type="button"
          className="ovnl-brand"
          onClick={() => {
            engineRef.current?.followVehicle(null);
            engineRef.current?.flyTo(15.5005, 73.833, 15.3, prefs.is3D ? 60 : 0, -28);
          }}
          title="Center on Panaji waterfront"
        >
          <span className="ovnl-brand-mark" aria-hidden="true">
            <svg viewBox="0 0 32 32" width="18" height="18">
              <path
                d="M9 12h11l-3-3m6 11H12l3 3"
                stroke="#121a2e"
                strokeWidth="2.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                fill="none"
              />
            </svg>
          </span>
          <span className="ovnl-brand-word">GOA LIVE</span>
        </button>

        <TransitSearch
          entries={searchEntries}
          onSelect={handleSearchSelect}
          onFocusRefresh={refreshSearchEntries}
        />

        <div id="go" className="ovnl-go" role="navigation" aria-label="Modes and actions">
          <button
            type="button"
            className="primary"
            onClick={() => handleRideRandom()}
          >
            <span>Ride along</span>
          </button>

          <button id="tab-drive" type="button" onClick={() => onSwitchTab('drive')}>
            <CarFront size={14} />
            <span className="ovnl-label-hide-sm">3D Drive</span>
          </button>

          <button id="tab-terrain" type="button" onClick={() => onSwitchTab('terrain')}>
            <MapIcon size={14} />
            <span className="ovnl-label-hide-sm">Terrain</span>
          </button>

          <div ref={alertsWrapRef}>
            <button
              type="button"
              aria-expanded={alertsOpen}
              aria-pressed={alertsOpen}
              onClick={() => {
                setAlertsOpen((prev) => !prev);
                setTimeMenuOpen(false);
                setPrefsMenuOpen(false);
              }}
            >
              <span className="ovnl-label-hide-sm">Alerts</span>
              {alerts.length > 0 ? (
                <span
                  className={`ovnl-alert-dot${hasMajorAlert ? ' is-major' : ''}`}
                  aria-label={`${alerts.length} advisories`}
                />
              ) : null}
            </button>

            {alertsOpen ? (
              <div className="ovnl-alerts-pop" role="region" aria-label="Goa transit advisories">
                <div className="ovnl-alerts-head">
                  <h3>Live advisories</h3>
                  <span className="ovnl-alert-count">{alerts.length}</span>
                </div>
                {alerts.length === 0 ? (
                  <p className="ovnl-alert-summary">
                    All Goa corridors running normally.
                  </p>
                ) : (
                  alerts.map((alert) => (
                    <button
                      key={alert.id}
                      type="button"
                      className={`ovnl-alert-card is-${alert.severity}`}
                      onClick={() => {
                        engineRef.current?.followVehicle(null);
                        engineRef.current?.flyTo(alert.lat, alert.lon, 15.6, prefs.is3D ? 56 : 0);
                        setAlertsOpen(false);
                      }}
                    >
                      <div className="ovnl-alert-card-top">
                        <span
                          className={`ovnl-badge${
                            isLightTextNeeded(TRANSIT_MODE_COLORS[alert.mode])
                              ? ' is-light-text'
                              : ''
                          }`}
                          data-mode={alert.mode}
                          style={{ '--c': TRANSIT_MODE_COLORS[alert.mode] } as CSSProperties}
                        >
                          {alert.area}
                        </span>
                        <span className="ovnl-alert-meta">{alert.updatedAt}</span>
                      </div>
                      <span className="ovnl-alert-title">{alert.title}</span>
                      <p className="ovnl-alert-summary">{alert.summary}</p>
                    </button>
                  ))
                )}
              </div>
            ) : null}
          </div>
        </div>
      </header>

      {/* Top-right single elevated controls pill */}
      <div
        id="controls"
        ref={topControlsRef}
        className="ovnl-controls"
        role="toolbar"
        aria-label="Map view controls"
      >
        <button
          type="button"
          className="ovnl-ctrl-btn is-realistic"
          aria-pressed={prefs.realistic}
          onClick={() => updatePrefs({ realistic: !prefs.realistic })}
          title="Toggle satellite imagery + realistic 3D vs matte vector map"
        >
          <span>Realistic</span>
        </button>

        <button
          type="button"
          className="ovnl-ctrl-btn icon-only"
          aria-label="Lighting and weather"
          aria-expanded={timeMenuOpen}
          aria-pressed={timeMenuOpen || prefs.rain}
          title="Lighting & weather"
          onClick={() => {
            setTimeMenuOpen((prev) => !prev);
            setPrefsMenuOpen(false);
            setAlertsOpen(false);
          }}
        >
          <ActiveTimeIcon size={17} />
        </button>

        {timeMenuOpen ? (
          <div className="ovnl-weather-pop" role="menu">
            <div className="ovnl-pop-title">Sky &amp; time</div>
            <div className="ovnl-time-grid">
              {TIME_MODES.map((tm) => {
                const activeMode = prefs.timeMode === tm.id;
                return (
                  <button
                    key={tm.id}
                    type="button"
                    className={`ovnl-chip-btn${activeMode ? ' is-active' : ''}`}
                    aria-pressed={activeMode}
                    onClick={() => updatePrefs({ timeMode: tm.id })}
                  >
                    <span>{tm.label}</span>
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              className="ovnl-pref-row"
              aria-pressed={prefs.rain}
              onClick={() => updatePrefs({ rain: !prefs.rain })}
            >
              <span className="ovnl-pref-label">
                <CloudRain size={14} />
                <span>Monsoon rain</span>
              </span>
              <span
                className={`ovnl-sw${prefs.rain ? ' is-on' : ''}`}
                style={{ '--c': '#74e3cf' } as CSSProperties}
                aria-hidden="true"
              />
            </button>
          </div>
        ) : null}

        <button
          type="button"
          className="ovnl-ctrl-btn"
          aria-label={`Switch to ${prefs.is3D ? '2D' : '3D'} view`}
          aria-pressed={false}
          title={prefs.is3D ? 'Switch to 2D (2)' : 'Switch to 3D (3)'}
          onClick={() => {
            const next3D = !prefs.is3D;
            engineRef.current?.set3D(next3D);
            updatePrefs({ is3D: next3D });
          }}
        >
          <span>{prefs.is3D ? '3D' : '2D'}</span>
        </button>

        <button
          type="button"
          className="ovnl-ctrl-btn icon-only"
          aria-label="Frame all of Goa"
          title="Whole Goa"
          onClick={() => {
            engineRef.current?.followVehicle(null);
            engineRef.current?.fitWholeGoa();
          }}
        >
          <Maximize2 size={15} />
        </button>

        <button
          type="button"
          className="ovnl-ctrl-btn icon-only"
          aria-label="Center on Panaji"
          title="Center on Panaji waterfront"
          onClick={() => {
            engineRef.current?.followVehicle(null);
            engineRef.current?.flyTo(15.5005, 73.833, 15.3, prefs.is3D ? 60 : 0, -28);
          }}
        >
          <Crosshair size={16} />
        </button>

        <button
          type="button"
          className="ovnl-ctrl-btn icon-only"
          aria-label="Display settings"
          aria-expanded={prefsMenuOpen}
          aria-pressed={prefsMenuOpen}
          title="Map settings"
          onClick={() => {
            setPrefsMenuOpen((prev) => !prev);
            setTimeMenuOpen(false);
            setAlertsOpen(false);
          }}
        >
          <SlidersHorizontal size={16} />
        </button>

        {prefsMenuOpen ? (
          <div className="ovnl-prefsmenu" role="dialog" aria-label="Display preferences">
            <div className="ovnl-prefs-section">
              <div className="ovnl-pop-title">Appearance</div>
              <div className="ovnl-seg" role="group" aria-label="Interface theme">
                <button
                  type="button"
                  className={prefs.appearance === 'dark' ? 'is-active' : undefined}
                  aria-pressed={prefs.appearance === 'dark'}
                  onClick={() => updatePrefs({ appearance: 'dark' })}
                >
                  Dark
                </button>
                <button
                  type="button"
                  className={prefs.appearance === 'light' ? 'is-active' : undefined}
                  aria-pressed={prefs.appearance === 'light'}
                  onClick={() => updatePrefs({ appearance: 'light' })}
                >
                  Light
                </button>
              </div>
            </div>

            <div className="ovnl-prefs-section">
              <button
                type="button"
                className="ovnl-pref-row"
                aria-pressed={prefs.streetNames}
                onClick={() => updatePrefs({ streetNames: !prefs.streetNames })}
              >
                <span className="ovnl-pref-label">Street names</span>
                <span
                  className={`ovnl-sw${prefs.streetNames ? ' is-on' : ''}`}
                  style={{ '--c': '#ffc917' } as CSSProperties}
                  aria-hidden="true"
                />
              </button>

              <button
                type="button"
                className="ovnl-pref-row"
                aria-pressed={prefs.trees}
                onClick={() => updatePrefs({ trees: !prefs.trees })}
              >
                <span className="ovnl-pref-label">Trees</span>
                <span
                  className={`ovnl-sw${prefs.trees ? ' is-on' : ''}`}
                  style={{ '--c': '#7fd8a8' } as CSSProperties}
                  aria-hidden="true"
                />
              </button>

              <button
                type="button"
                className="ovnl-pref-row"
                aria-pressed={prefs.rentalHubs}
                onClick={() => updatePrefs({ rentalHubs: !prefs.rentalHubs })}
              >
                <span className="ovnl-pref-label">Rental hubs</span>
                <span
                  className={`ovnl-sw${prefs.rentalHubs ? ' is-on' : ''}`}
                  style={{ '--c': '#ffc917' } as CSSProperties}
                  aria-hidden="true"
                />
              </button>

              <button
                type="button"
                className="ovnl-pref-row"
                aria-pressed={prefs.landmarks}
                onClick={() => updatePrefs({ landmarks: !prefs.landmarks })}
              >
                <span className="ovnl-pref-label">Landmarks</span>
                <span
                  className={`ovnl-sw${prefs.landmarks ? ' is-on' : ''}`}
                  style={{ '--c': '#8b9dff' } as CSSProperties}
                  aria-hidden="true"
                />
              </button>
            </div>

            <div className="ovnl-prefs-section">
              <button
                type="button"
                className="ovnl-pref-action"
                onClick={handleToggleTvMode}
              >
                <span className="ovnl-pref-label">
                  <MonitorPlay size={14} />
                  <span>TV view</span>
                </span>
              </button>

              <button
                type="button"
                className="ovnl-pref-action"
                onClick={() => {
                  updatePrefs({ hideUi: true });
                  setPrefsMenuOpen(false);
                  notify('Press H to show buttons again');
                }}
              >
                <span className="ovnl-pref-label">
                  <EyeOff size={14} />
                  <span>Hide buttons</span>
                </span>
                <kbd>H</kbd>
              </button>

              <button
                type="button"
                className="ovnl-pref-action"
                onClick={() => {
                  setAboutOpen(true);
                  setPrefsMenuOpen(false);
                }}
              >
                <span className="ovnl-pref-label">
                  <Info size={14} />
                  <span>About this map</span>
                </span>
              </button>
            </div>
          </div>
        ) : null}
      </div>

      {/* Bottom-left live counter legend */}
      <TransitLegend
        totalVehicles={totalVehicles}
        counts={counts}
        filters={filters}
        colorBy={prefs.colorBy}
        onToggleMode={handleToggleMode}
        onSoloMode={handleSoloMode}
        onChangeColorBy={(colorBy) => updatePrefs({ colorBy })}
      />

      {/* Dismissible onboarding card beside legend */}
      {helloOpen && !selectedVehicle && !prefs.hideUi && !prefs.tvMode ? (
        <section id="hello" className="ovnl-hello" aria-label="Welcome to Goa Live">
          <button
            type="button"
            className="ovnl-hello-close"
            onClick={dismissHello}
            aria-label="Dismiss welcome card"
          >
            <X size={15} />
          </button>
          <h2>Everything in Goa is moving right now.</h2>
          <p>
            Track Konkan &amp; SWR trains, Kadamba EV buses, Mandovi ferries,
            ships, GOI/GOX flights and highway traffic across real 3D Goa
            bridges and terrain.
          </p>
          <div className="ovnl-hello-actions">
            <button
              type="button"
              className="primary"
              onClick={() => handleRideRandom('train')}
            >
              Ride a train
            </button>
            <button type="button" onClick={() => handleRideRandom('plane')}>
              Follow a plane
            </button>
            <button
              type="button"
              onClick={() => {
                dismissHello();
                engineRef.current?.followVehicle(null);
                engineRef.current?.flyTo(15.5026, 73.8364, 15.8, 66, -112);
              }}
            >
              Watch Atal Setu
            </button>
            <button
              type="button"
              onClick={() => {
                dismissHello();
                engineRef.current?.followVehicle(null);
                engineRef.current?.flyTo(15.4989, 73.8278, 15.6, 58, -32);
              }}
            >
              See Panaji
            </button>
          </div>
        </section>
      ) : null}

      {/* Right-side Vehicle Inspector panel */}
      {showPanel && selectedVehicle ? (
        <VehicleInspector
          vehicle={selectedVehicle}
          displayColor={selectedColor}
          followCamera={followCamera}
          nightFactor={nightFactor}
          onSelectCamera={handleSelectCamera}
          onStopFollowing={() => handleFollowVehicle(null)}
          onToggleTvMode={handleToggleTvMode}
          onFlyToStop={(lat, lon) => {
            engineRef.current?.flyTo(lat, lon, 16.2, prefs.is3D ? 56 : 0);
          }}
          onNotify={notify}
        />
      ) : null}

      {/* Bottom-right camera pad */}
      <CameraPad
        dragMode={prefs.dragMode}
        bearingDeg={snapshot?.activeBearingDeg ?? 0}
        onChangeDragMode={(dragMode) => updatePrefs({ dragMode })}
        onPan={(dx, dy) => engineRef.current?.panBy(dx, dy)}
        onTilt={(delta) => engineRef.current?.tiltBy(delta)}
        onRotate={(delta) => engineRef.current?.rotateBy(delta)}
        onResetNorth={() => engineRef.current?.resetNorth()}
        onZoom={(delta) => engineRef.current?.zoomBy(delta)}
      />

      {/* Bottom-right attribution pill */}
      <footer className="ovnl-foot">
        <span>Goa Live · © OpenStreetMap · OpenFreeMap · Esri</span>
        <button
          type="button"
          className="ovnl-foot-btn"
          onClick={() => setAboutOpen(true)}
        >
          more sources
        </button>
      </footer>

      {/* Floating button to restore UI when hidden via H */}
      {prefs.hideUi && !prefs.tvMode ? (
        <button
          type="button"
          className="ovnl-restore-pill"
          onClick={() => updatePrefs({ hideUi: false })}
        >
          <Eye size={14} />
          <span>Show buttons (H)</span>
        </button>
      ) : null}

      {/* Lean-back TV Kiosk Mode overlay */}
      {prefs.tvMode ? (
        <div
          id="tv"
          className="ovnl-tv"
          role="region"
          aria-label="TV kiosk view"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              updatePrefs({ tvMode: false });
            }
          }}
        >
          <div className="ovnl-tv-top">
            <button
              type="button"
              className="ovnl-tv-exit"
              onClick={() => updatePrefs({ tvMode: false })}
            >
              <X size={14} />
              <span>Exit TV</span>
            </button>
            <div className="ovnl-tv-clock">
              {snapshot?.clockText || 'IST'}
            </div>
          </div>

          {selectedVehicle ? (
            <div
              className="ovnl-tv-card"
              style={{ '--c': selectedColor } as CSSProperties}
            >
              <div className="ovnl-panel-meta">
                <span
                  className={`ovnl-badge${
                    isLightTextNeeded(selectedColor) ? ' is-light-text' : ''
                  }`}
                  data-mode={selectedVehicle.mode}
                  style={{ '--c': selectedColor } as CSSProperties}
                >
                  {selectedVehicle.code}
                </span>
                <span>
                  {selectedVehicle.routeName} · {selectedVehicle.operator}
                </span>
              </div>
              <h2 className="ovnl-tv-dest">To {selectedVehicle.destination}</h2>
              <div className="ovnl-tv-meta">
                <span>
                  Next: {selectedVehicle.nextStopName} ·{' '}
                  {selectedVehicle.nextStopTime}
                </span>
              </div>
              <div className="ovnl-tv-stats">
                <span>
                  {selectedVehicle.speedKmh <= 1
                    ? 'At stop'
                    : `${Math.round(selectedVehicle.speedKmh)} km/h`}
                </span>
                <span
                  className={
                    selectedVehicle.delayMin <= 0
                      ? 'is-ok'
                      : selectedVehicle.delayMin < 5
                        ? 'is-late'
                        : 'is-vlate'
                  }
                >
                  {selectedVehicle.delayMin <= 0
                    ? 'On time'
                    : `+${selectedVehicle.delayMin} min`}
                </span>
              </div>
              <div className="ovnl-ruler-track">
                <div
                  className="ovnl-ruler-fill"
                  style={{
                    width: `${Math.max(0, Math.min(100, selectedVehicle.progress * 100))}%`,
                    background: selectedColor,
                  }}
                />
              </div>
              <div className="ovnl-tv-hint">
                {totalVehicles.toLocaleString()} live in Goa · Press Esc or click
                Exit TV to return
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* About this map modal */}
      {aboutOpen ? (
        <div
          className="ovnl-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="About Goa Live"
          onClick={(e) => {
            if (e.target === e.currentTarget) setAboutOpen(false);
          }}
        >
          <div className="ovnl-about-card">
            <div className="ovnl-alerts-head">
              <h2>About Goa Live</h2>
              <button
                type="button"
                className="ovnl-search-clear"
                onClick={() => setAboutOpen(false)}
                aria-label="Close about dialog"
              >
                <X size={14} />
              </button>
            </div>
            <p>
              Real-time inspired 3D transport visualization across Goa featuring
              Konkan &amp; SWR rail corridors, Kadamba EV &amp; KTC buses, River
              Navigation Ro-Ro ferries, Mandovi vessels, GOI/GOX flights, and
              highway traffic over real terrain and 3D bridges.
            </p>
            <p className="ovnl-source-note">
              Timetable positions, delays, and rental hub counts are simulated
              client-side from real Goa routes and stops for demonstration. Map
              imagery &amp; geometry © OpenStreetMap, OpenFreeMap, Esri World
              Imagery, and AWS Terrain Tiles.
            </p>
          </div>
        </div>
      ) : null}

      {/* Lightweight toast notification */}
      {toast ? (
        <div className="ovnl-toast" role="status" aria-live="polite">
          {toast}
        </div>
      ) : null}
    </div>
  );
}
