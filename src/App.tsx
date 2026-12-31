import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
  type Timestamp,
} from 'firebase/firestore';
import {
  Car,
  Bike,
  Truck,
  Compass,
  Map as MapIcon,
  Sun,
  Sunrise,
  Sunset,
  Moon,
  Plane,
  Volume2,
  VolumeX,
  Camera,
  Navigation,
  X,
  LogIn,
  LogOut,
  ExternalLink,
  Trophy,
  Play,
  Layers,
  Rotate3d,
  Megaphone,
  Radio,
} from 'lucide-react';
import { GoaRealEngine } from './game/GoaRealEngine';
import { Minimap } from './components/Minimap';
import { GoogleMapsTerrainTab } from './components/GoogleMapsTerrainTab';
import { RoutesDrawer } from './components/RoutesDrawer';
import { GoaLiveView } from './components/GoaLiveView';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  isAuthPopupBlockedCode,
  isEmbeddedFrame,
  normalizeLocalhostForAuth,
  OperationType,
} from './firebase';
import type {
  ActiveTab,
  ChallengeStatus,
  GameHudState,
  LeaderboardRun,
  MapStyleMode,
  RoadSurface,
  SavedRouteRecord,
  TimeOfDay,
  VehicleId,
} from './types/goa';

const INITIAL_HUD: GameHudState = {
  ready: false,
  started: false,
  loadingLabel: 'Loading Goa 3D...',
  loadingPct: 5,
  speedKmh: 0,
  headingDeg: 0,
  elevationM: 0,
  x: 0,
  z: 0,
  lat: 15.4989,
  lon: 73.8278,
  nearestRoad: 'Mandovi Promenade',
  nearestPlace: 'Panaji',
  vehicle: 'roadster',
  timeOfDay: 'sunset',
  cameraMode: 'chase',
  mapStyle: 'satellite',
  flightMode: false,
  autopilot: false,
  muted: false,
  totalDistanceKm: 0,
  discoveredIds: [],
  activeRoute: null,
  challenge: null,
  toast: null,
  fps: 60,
  majorRoadCount: 0,
  minorRoadCount: 0,
};

const COMPASS_LABELS: Record<number, string> = {
  0: 'N',
  45: 'NE',
  90: 'E',
  135: 'SE',
  180: 'S',
  225: 'SW',
  270: 'W',
  315: 'NW',
};
const COMPASS_TICKS: number[] = Array.from({ length: 24 }, (_, i) => i * 15);
const CARDINALS_8 = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

const RPM_SEGMENTS = 18;
const RPM_ARC_RADIUS = 30;
const RPM_ARC_CIRCUMFERENCE = Math.PI * RPM_ARC_RADIUS; // 180° semicircle

const SURFACE_META: Record<RoadSurface, { label: string; className: string }> = {
  asphalt: { label: 'ASPHALT', className: 'surface-asphalt' },
  bridge: { label: 'BRIDGE DECK', className: 'surface-bridge' },
  sand: { label: 'BEACH SAND', className: 'surface-sand' },
  cobble: { label: 'COBBLE', className: 'surface-cobble' },
  offroad: { label: 'OFF-ROAD', className: 'surface-offroad' },
};

function getCardinalLabel(deg: number): string {
  const norm = ((deg % 360) + 360) % 360;
  return CARDINALS_8[Math.round(norm / 45) % 8];
}

function formatGearLabel(gear: number | undefined, flightMode: boolean): string {
  if (flightMode) return 'F';
  const g = gear ?? 1;
  if (g < 0) return 'R';
  if (g === 0) return 'N';
  return String(Math.min(6, Math.round(g)));
}

function formatTime(ms: number): string {
  const s = Math.max(0, ms / 1000);
  const mins = Math.floor(s / 60);
  const secs = Math.floor(s % 60);
  const tenths = Math.floor((s * 10) % 10);
  return `${mins}:${secs.toString().padStart(2, '0')}.${tenths}`;
}

function toEpochMs(val: unknown): number {
  if (typeof val === 'number') return val;
  if (val && typeof (val as Timestamp).toMillis === 'function') {
    return (val as Timestamp).toMillis();
  }
  return 0;
}

function safeDisplayName(user: User): string {
  const raw = user.displayName && user.displayName.trim().length > 0 ? user.displayName.trim() : 'Goa Driver';
  return Array.from(raw).slice(0, 40).join('');
}

/** onExit: set when the app is opened from the Earth map; its Live tab then leads back there. */
export function App({ initialTab = 'live', onExit }: { initialTab?: ActiveTab; onExit?: () => void } = {}) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<GoaRealEngine | null>(null);
  const pendingDriveAtRef = useRef<{ lat: number; lon: number; label: string } | null>(null);

  const [hud, setHud] = useState<GameHudState>(INITIAL_HUD);
  const hudReadyRef = useRef(false);
  hudReadyRef.current = hud.ready;
  const [activeTab, setActiveTab] = useState<ActiveTab>(initialTab);
  const [driveMounted, setDriveMounted] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const [user, setUser] = useState<User | null>(null);
  const [profileHydrated, setProfileHydrated] = useState(false);
  const [authPopupError, setAuthPopupError] = useState(false);
  const [leaderboard, setLeaderboard] = useState<LeaderboardRun[]>([]);
  const [savedRoutes, setSavedRoutes] = useState<SavedRouteRecord[]>([]);
  const [finishedRun, setFinishedRun] = useState<{ status: ChallengeStatus; vehicle: VehicleId } | null>(null);
  const [savingRun, setSavingRun] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [gearPulse, setGearPulse] = useState(false);
  const [hornPulse, setHornPulse] = useState(false);
  const prevGearRef = useRef<string>('1');
  const hornTimerRef = useRef<number | null>(null);

  const gearLabel = formatGearLabel(hud.gear, hud.flightMode);

  useEffect(() => {
    if (prevGearRef.current !== gearLabel) {
      prevGearRef.current = gearLabel;
      setGearPulse(true);
      const t = window.setTimeout(() => setGearPulse(false), 240);
      return () => window.clearTimeout(t);
    }
  }, [gearLabel]);

  useEffect(() => {
    return () => {
      if (hornTimerRef.current !== null) window.clearTimeout(hornTimerRef.current);
    };
  }, []);

  const handleHorn = useCallback(() => {
    (engineRef.current as unknown as { playHorn?: () => void })?.playHorn?.();
    setHornPulse(true);
    if (hornTimerRef.current !== null) window.clearTimeout(hornTimerRef.current);
    hornTimerRef.current = window.setTimeout(() => {
      setHornPulse(false);
      hornTimerRef.current = null;
    }, 220);
  }, []);

  useEffect(() => {
    normalizeLocalhostForAuth();
  }, []);

  // Public leaderboard listener (bounded limit 25 matching firestore.rules; only while on 3D Drive tab)
  useEffect(() => {
    if (activeTab !== 'drive') return;
    const q = query(collection(db, 'runs'), orderBy('timeMs', 'asc'), limit(25));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setLeaderboard(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<LeaderboardRun, 'id'>) })),
        );
      },
      (err) => {
        if (err.code !== 'permission-denied') {
          console.warn('Leaderboard listener error:', err.message);
        }
      },
    );
    return () => unsub();
  }, [activeTab]);

  // Authenticated-only listeners for saved routes & player progress
  useEffect(() => {
    let unsubSaved: (() => void) | null = null;
    let activeSeq = 0;
    let disposed = false;

    const unsubAuth = onAuthStateChanged(auth, async (nextUser) => {
      const seq = ++activeSeq;
      setUser(nextUser);
      setProfileHydrated(false);
      unsubSaved?.();
      unsubSaved = null;
      if (!nextUser) {
        setSavedRoutes([]);
        return;
      }

      let hydratedOk = false;
      try {
        const ref = doc(db, 'players', nextUser.uid);
        const snap = await getDoc(ref);
        if (disposed || seq !== activeSeq || auth.currentUser?.uid !== nextUser.uid) return;
        if (snap.exists()) {
          const data = snap.data() as {
            discoveredLandmarks?: string[];
            totalDistanceKm?: number;
            preferredVehicle?: VehicleId;
          };
          engineRef.current?.hydrateDiscovered(
            Array.isArray(data.discoveredLandmarks) ? data.discoveredLandmarks : [],
            typeof data.totalDistanceKm === 'number' ? data.totalDistanceKm : 0,
          );
          if (data.preferredVehicle) {
            engineRef.current?.setVehicle(data.preferredVehicle);
          }
        }
        hydratedOk = true;
      } catch (err) {
        console.warn('Player profile load notice:', err);
      }

      if (disposed || seq !== activeSeq || auth.currentUser?.uid !== nextUser.uid) return;
      if (hydratedOk) setProfileHydrated(true);

      const srQuery = query(
        collection(db, 'savedRoutes'),
        where('ownerId', '==', nextUser.uid),
        limit(30),
      );
      unsubSaved = onSnapshot(
        srQuery,
        (snap) => {
          const rows = snap.docs
            .map((d) => {
              const raw = d.data() as Record<string, unknown>;
              return {
                id: d.id,
                ownerId: String(raw.ownerId || ''),
                title: String(raw.title || ''),
                fromName: String(raw.fromName || ''),
                toName: String(raw.toName || ''),
                fromX: Number(raw.fromX || 0),
                fromZ: Number(raw.fromZ || 0),
                toX: Number(raw.toX || 0),
                toZ: Number(raw.toZ || 0),
                distanceKm: Number(raw.distanceKm || 0),
                createdAt: toEpochMs(raw.createdAt),
              };
            })
            .sort((a, b) => b.createdAt - a.createdAt);
          setSavedRoutes(rows);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'savedRoutes'),
      );
    });

    return () => {
      disposed = true;
      activeSeq++;
      unsubSaved?.();
      unsubAuth();
    };
  }, []);

  useEffect(() => {
    if (activeTab === 'drive' && !driveMounted) {
      setDriveMounted(true);
    }
  }, [activeTab, driveMounted]);

  // Mount real-world MapLibre + Three.js Goa 3D driving engine lazily when 3D Drive is first opened
  useEffect(() => {
    if (!driveMounted || !stageRef.current || engineRef.current) return;
    const engine = new GoaRealEngine(stageRef.current, {
      onHud: (next) => {
        setHud(next);
        if (next.ready && pendingDriveAtRef.current) {
          const target = pendingDriveAtRef.current;
          pendingDriveAtRef.current = null;
          window.setTimeout(() => {
            engine.teleportLatLon(target.lat, target.lon, target.label);
          }, 0);
        }
      },
      onChallengeFinish: (status, vehicle) => {
        setRunError(null);
        setFinishedRun({ status, vehicle });
      },
    });
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, [driveMounted]);

  // Sync player exploration progress using serverTimestamp() AFTER initial hydration completes
  useEffect(() => {
    if (!user || !profileHydrated || !hud.started || hud.discoveredIds.length === 0) return;
    const timer = window.setTimeout(() => {
      const ref = doc(db, 'players', user.uid);
      setDoc(ref, {
        ownerId: user.uid,
        displayName: safeDisplayName(user),
        totalDistanceKm: Number(hud.totalDistanceKm.toFixed(2)),
        discoveredLandmarks: hud.discoveredIds.slice(0, 40),
        preferredVehicle: hud.vehicle,
        updatedAt: serverTimestamp(),
      }).catch((err) => {
        console.warn('Player profile sync failed:', err?.message || err);
      });
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [user, profileHydrated, hud.discoveredIds.length, hud.vehicle, hud.started, Math.floor(hud.totalDistanceKm)]);

  useEffect(() => {
    engineRef.current?.setPaused(activeTab !== 'drive');
  }, [activeTab]);

  const ensureSignedIn = useCallback(async (): Promise<User | null> => {
    if (auth.currentUser) return auth.currentUser;
    if (isEmbeddedFrame()) {
      setAuthPopupError(true);
    }
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      setAuthPopupError(false);
      return cred.user;
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (isAuthPopupBlockedCode(code)) {
        setAuthPopupError(true);
      }
      return null;
    }
  }, []);

  const handleStartChallenge = useCallback(async (routeId: string) => {
    const vehicle = hud.vehicle;
    engineRef.current?.startChallenge(routeId);
    const u = auth.currentUser;
    if (!u) return;
    try {
      const idToken = await u.getIdToken();
      const resp = await fetch('/api/challenges/start', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ routeId, vehicle }),
      });
      if (!resp.ok) {
        const d = (await resp.json().catch(() => ({}))) as { error?: string };
        console.warn('Ranked start warning:', d.error || resp.status);
      }
    } catch (err) {
      console.warn('Unable to register ranked challenge start:', err);
    }
  }, [hud.vehicle]);

  const handleSaveCurrentRoute = useCallback(async () => {
    const r = hud.activeRoute;
    if (!r) return;
    const u = await ensureSignedIn();
    if (!u) return;
    try {
      await addDoc(collection(db, 'savedRoutes'), {
        ownerId: u.uid,
        title: `${r.fromName} → ${r.toName}`.slice(0, 64),
        fromName: r.fromName.slice(0, 48),
        toName: r.toName.slice(0, 48),
        fromX: Number(r.fromX.toFixed(1)),
        fromZ: Number(r.fromZ.toFixed(1)),
        toX: Number(r.toX.toFixed(1)),
        toZ: Number(r.toZ.toFixed(1)),
        distanceKm: Number(r.distanceKm.toFixed(2)),
        createdAt: serverTimestamp(),
      });
      setDrawerOpen(true);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'savedRoutes');
    }
  }, [hud.activeRoute, ensureSignedIn]);

  const handleSubmitFinishedRun = useCallback(async () => {
    if (!finishedRun) return;
    setSavingRun(true);
    setRunError(null);
    try {
      const u = await ensureSignedIn();
      if (!u) {
        setSavingRun(false);
        return;
      }
      const idToken = await u.getIdToken();
      const resp = await fetch('/api/challenges/finish', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          routeId: finishedRun.status.routeId,
          vehicle: finishedRun.vehicle,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as { error?: string };
      if (!resp.ok) {
        setRunError(data.error || 'Could not verify run on server.');
        return;
      }
      setFinishedRun(null);
      setDrawerOpen(true);
    } catch (err) {
      setRunError(err instanceof Error ? err.message : 'Unable to reach leaderboard server.');
    } finally {
      setSavingRun(false);
    }
  }, [finishedRun, ensureSignedIn]);

  const handleDeleteSavedRoute = useCallback(async (id: string) => {
    try {
      await deleteDoc(doc(db, 'savedRoutes', id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `savedRoutes/${id}`);
    }
  }, []);

  const handleDeleteRun = useCallback(async (id: string) => {
    try {
      await deleteDoc(doc(db, 'runs', id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `runs/${id}`);
    }
  }, []);

  const world = engineRef.current?.getWorld() || null;
  const landmarks = engineRef.current?.getFeaturedLandmarks() || [];

  const todIcons: Array<{ id: TimeOfDay; icon: React.ReactNode; label: string }> = [
    { id: 'dawn', icon: <Sunrise size={14} />, label: 'Dawn' },
    { id: 'noon', icon: <Sun size={14} />, label: 'Noon' },
    { id: 'sunset', icon: <Sunset size={14} />, label: 'Sunset' },
    { id: 'night', icon: <Moon size={14} />, label: 'Night' },
  ];

  const standaloneUrl = typeof window !== 'undefined' ? window.location.href : '#';

  const normHeading = ((Math.round(hud.headingDeg) % 360) + 360) % 360;
  const cardinal = getCardinalLabel(normHeading);
  const rpm = Math.max(0, Math.min(1, hud.rpm ?? 0));
  const activeRpmSegments = Math.round(rpm * RPM_SEGMENTS);
  const isRedline = !hud.flightMode && rpm >= 0.88;
  const rpmArcOffset = RPM_ARC_CIRCUMFERENCE * (1 - rpm);
  const surfaceInfo = hud.flightMode
    ? { label: 'AIRBORNE', className: 'surface-air' }
    : hud.surface
      ? SURFACE_META[hud.surface]
      : null;

  return (
    <div className="app-shell">
      <div
        ref={stageRef}
        className={`canvas-stage ${activeTab !== 'drive' ? 'hidden-stage' : ''}`}
      />

      {activeTab === 'live' && (
        <GoaLiveView active={activeTab === 'live'} onSwitchTab={setActiveTab} />
      )}

      {activeTab === 'terrain' && (
        <GoogleMapsTerrainTab
          onDriveAt={(lat, lon, label) => {
            setActiveTab('drive');
            if (engineRef.current && hudReadyRef.current) {
              engineRef.current.teleportLatLon(lat, lon, label);
            } else {
              pendingDriveAtRef.current = { lat, lon, label };
              setDriveMounted(true);
            }
          }}
        />
      )}

      {activeTab !== 'live' && (
      <header className="topbar">
        <div className="topbar-group">
          <div className="brand-chip glass-panel">
            <span className="brand-dot" />
            <span>GOA 3D</span>
          </div>
          <div className="tab-switcher glass-panel" role="tablist">
            <button
              id="tab-live"
              role="tab"
              aria-selected={false}
              className="pill-btn"
              onClick={() => (onExit ? onExit() : setActiveTab('live'))}
            >
              <Radio size={14} /> {onExit ? 'Back to map' : 'Live 3D'}
            </button>
            <button
              id="tab-drive"
              role="tab"
              aria-selected={activeTab === 'drive'}
              className={`pill-btn ${activeTab === 'drive' ? 'active' : ''}`}
              onClick={() => setActiveTab('drive')}
            >
              <Car size={14} /> 3D Drive
            </button>
            <button
              id="tab-terrain"
              role="tab"
              aria-selected={activeTab === 'terrain'}
              className={`pill-btn ${activeTab === 'terrain' ? 'active' : ''}`}
              onClick={() => setActiveTab('terrain')}
            >
              <MapIcon size={14} /> Terrain Map
            </button>
          </div>
        </div>

        <div className="topbar-group">
          {activeTab === 'drive' && hud.started && (
            <>
              <button
                id="btn-open-routes"
                className={`action-chip glass-panel ${drawerOpen ? 'active' : ''}`}
                onClick={() => setDrawerOpen((o) => !o)}
              >
                <Compass size={14} /> Routes & Ranks
              </button>
              <button
                id="btn-flight"
                className={`action-chip glass-panel ${hud.flightMode ? 'active' : ''}`}
                onClick={() => engineRef.current?.toggleFlightMode()}
                title="Toggle drone flight mode (F)"
              >
                <Plane size={14} /> {hud.flightMode ? 'Driving' : 'Fly'}
              </button>
              <button
                id="btn-mute"
                className="icon-btn glass-panel"
                onClick={() => engineRef.current?.toggleMute()}
                aria-label="Toggle audio"
              >
                {hud.muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
              </button>
            </>
          )}

          {authPopupError && (
            <a
              href={standaloneUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="auth-chip glass-panel"
            >
              <ExternalLink size={13} /> Open in Browser to Sign In
            </a>
          )}

          {user ? (
            <button
              id="btn-sign-out"
              className="auth-chip glass-panel"
              onClick={() => signOut(auth)}
              title="Sign out"
            >
              {user.photoURL && <img src={user.photoURL} alt="" className="auth-avatar" />}
              <span>{safeDisplayName(user).split(' ')[0]}</span>
              <LogOut size={13} />
            </button>
          ) : (
            <button
              id="btn-sign-in"
              className="auth-chip glass-panel"
              onClick={() => ensureSignedIn()}
            >
              <LogIn size={13} /> Sign in with Google
            </button>
          )}
        </div>
      </header>
      )}

      {activeTab === 'drive' && !hud.started && (
        <div className="hero-overlay">
          <div className="hero-card">
            <h1 className="hero-title">Drive Every Route in Goa</h1>
            <p className="hero-sub">
              Explore the entire state from Tiracol to Palolem and Dudhsagar across real elevation terrain, coastal bridges, beaches, and 25,000+ mapped Goa roads.
            </p>
            <div className="hero-actions">
              <button
                id="btn-start-driving"
                className="hero-play-btn"
                disabled={!hud.ready}
                onClick={() => engineRef.current?.startDriving()}
              >
                <Play size={18} fill="currentColor" />
                {hud.ready ? 'Start Driving' : 'Loading Goa...'}
              </button>
              <button
                id="btn-hero-terrain"
                className="action-chip glass-panel"
                style={{ padding: '13px 20px', fontSize: '14px' }}
                onClick={() => setActiveTab('terrain')}
              >
                <MapIcon size={16} /> Explore Terrain Map
              </button>
            </div>
            {!hud.ready && (
              <div className="loading-track">
                <div className="loading-bar">
                  <div className="loading-fill" style={{ width: `${hud.loadingPct}%` }} />
                </div>
                <div className="loading-text">{hud.loadingLabel}</div>
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'drive' && hud.started && (
        <>
          <div
            className="hud-compass glass-panel"
            aria-label={`Heading ${normHeading} degrees ${cardinal}`}
          >
            <div className="compass-tape">
              <div className="compass-caret" />
              {COMPASS_TICKS.map((tickDeg) => {
                const delta = ((tickDeg - normHeading + 540) % 360) - 180;
                if (Math.abs(delta) > 72) return null;
                const label = COMPASS_LABELS[tickDeg];
                const isNorth = tickDeg === 0;
                const isCardinal = label !== undefined && label.length === 1;
                return (
                  <div
                    key={tickDeg}
                    className={`compass-tick ${label ? 'labeled' : ''} ${isNorth ? 'north' : ''} ${isCardinal ? 'cardinal' : ''}`}
                    style={{ left: `calc(50% + ${(delta * 1.48).toFixed(1)}px)` }}
                  >
                    <span className="compass-tick-mark" />
                    {label && <span className="compass-tick-label">{label}</span>}
                  </div>
                );
              })}
            </div>
            <div className="compass-readout">
              <span className="compass-deg">{normHeading.toString().padStart(3, '0')}°</span>
              <span className="compass-card">{cardinal}</span>
            </div>
          </div>

          <div className="hud-location glass-panel">
            <span className="hud-place">{hud.nearestPlace}</span>
            <span className="hud-road">
              <span>{hud.nearestRoad}</span>
              <span>· {hud.elevationM} m</span>
            </span>
          </div>

          {(hud.activeRoute || hud.challenge) && (
            <div className="hud-route-banner glass-panel">
              <Navigation size={14} className="accent-teal" />
              {hud.challenge ? (
                <span>
                  <strong>{hud.challenge.title}</strong> · CP {hud.challenge.checkpointIndex}/{hud.challenge.totalCheckpoints} ·{' '}
                  {formatTime(hud.challenge.elapsedMs)} · {hud.challenge.distanceRemainingKm.toFixed(1)} km
                </span>
              ) : (
                hud.activeRoute && (
                  <span>
                    To <strong>{hud.activeRoute.toName}</strong> · {hud.activeRoute.distanceKm.toFixed(1)} km
                  </span>
                )
              )}
              {!hud.challenge && hud.activeRoute && (
                <button
                  className={`pill-btn ${hud.autopilot ? 'active' : ''}`}
                  onClick={() => engineRef.current?.toggleAutopilot()}
                >
                  {hud.autopilot ? 'Cruise ON' : 'Auto-Cruise'}
                </button>
              )}
              <button
                className="icon-btn"
                onClick={() => engineRef.current?.clearRoute()}
                aria-label="Clear route"
              >
                <X size={13} />
              </button>
            </div>
          )}

          {hud.toast && <div className="hud-toast">{hud.toast}</div>}

          <div className="hud-bottom-left">
            <div className={`speedometer glass-panel ${isRedline ? 'redline' : ''} ${hud.drifting ? 'is-drifting' : ''}`}>
              <div className="rpm-bar" aria-label={`RPM ${Math.round(rpm * 100)}%`}>
                {Array.from({ length: RPM_SEGMENTS }, (_, idx) => {
                  const zone = idx >= 14 ? 'red' : idx >= 10 ? 'amber' : 'emerald';
                  const lit = idx < activeRpmSegments;
                  return (
                    <span
                      key={idx}
                      className={`rpm-seg ${zone} ${lit ? 'lit' : ''}`}
                    />
                  );
                })}
              </div>

              <div className="speedo-main">
                <div
                  className={`gear-badge ${gearPulse ? 'shift-pulse' : ''} ${gearLabel === 'R' ? 'is-reverse' : ''} ${gearLabel === 'N' ? 'is-neutral' : ''} ${isRedline ? 'is-redline' : ''}`}
                  aria-label={`Gear ${gearLabel}`}
                >
                  <span className="gear-label">GEAR</span>
                  <span className="gear-val">{gearLabel}</span>
                </div>

                <div className="speedo-center">
                  <svg className="rpm-arc-svg" viewBox="0 0 72 40" aria-hidden="true">
                    <defs>
                      <linearGradient id="goaRpmArcGrad" x1="0%" y1="100%" x2="100%" y2="0%">
                        <stop offset="0%" stopColor="#10b981" />
                        <stop offset="60%" stopColor="#f59e0b" />
                        <stop offset="100%" stopColor="#ef4444" />
                      </linearGradient>
                    </defs>
                    <path
                      d="M 6 36 A 30 30 0 0 1 66 36"
                      className="rpm-arc-track"
                    />
                    <path
                      d="M 6 36 A 30 30 0 0 1 66 36"
                      className="rpm-arc-fill"
                      stroke="url(#goaRpmArcGrad)"
                      strokeDasharray={RPM_ARC_CIRCUMFERENCE}
                      strokeDashoffset={rpmArcOffset}
                    />
                  </svg>
                  <div className="speed-readout">
                    <span className="speed-val">{hud.speedKmh}</span>
                    <span className="speed-unit">{hud.flightMode ? 'km/h fly' : 'km/h'}</span>
                  </div>
                </div>

                {(surfaceInfo || hud.drifting || hud.autopilot) && (
                  <div className="telemetry-chips">
                    {hud.drifting && <span className="status-chip chip-drift">DRIFT</span>}
                    {hud.autopilot && !hud.flightMode && <span className="status-chip chip-cruise">CRUISE</span>}
                    {surfaceInfo && (
                      <span className={`status-chip ${surfaceInfo.className}`}>{surfaceInfo.label}</span>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className="hud-submetrics glass-panel">
              <span>{hud.totalDistanceKm < 10 ? hud.totalDistanceKm.toFixed(2) : hud.totalDistanceKm.toFixed(1)} km</span>
              <span>· {hud.discoveredIds.length}/{landmarks.length} spots</span>
              <span>· {(hud.majorRoadCount + hud.minorRoadCount).toLocaleString()} roads</span>
              <span>· {hud.fps} fps</span>
            </div>

            <div className="dock-row">
              <div className="dock-pill glass-panel">
                {(
                  [
                    { id: 'roadster', icon: <Car size={14} />, label: 'Car' },
                    { id: 'scooter', icon: <Bike size={14} />, label: 'Scooter' },
                    { id: 'suv', icon: <Truck size={14} />, label: 'SUV' },
                  ] as Array<{ id: VehicleId; icon: React.ReactNode; label: string }>
                ).map((v) => (
                  <button
                    key={v.id}
                    id={`vehicle-${v.id}`}
                    className={`pill-btn ${hud.vehicle === v.id ? 'active' : ''}`}
                    onClick={() => engineRef.current?.setVehicle(v.id)}
                  >
                    {v.icon} {v.label}
                  </button>
                ))}
              </div>
              <div className="dock-pill glass-panel">
                <span style={{ display: 'inline-flex', alignItems: 'center', padding: '0 4px', color: 'var(--teal)' }}>
                  <Layers size={13} />
                </span>
                {(
                  [
                    { id: 'satellite', label: 'Satellite' },
                    { id: 'terrain', label: 'Terrain' },
                    { id: 'streets', label: 'Map 3D' },
                  ] as Array<{ id: MapStyleMode; label: string }>
                ).map((m) => (
                  <button
                    key={m.id}
                    id={`mapstyle-${m.id}`}
                    className={`pill-btn ${hud.mapStyle === m.id ? 'active' : ''}`}
                    onClick={() => engineRef.current?.setMapStyle(m.id)}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              <div className="dock-pill glass-panel">
                {todIcons.map((t) => (
                  <button
                    key={t.id}
                    id={`tod-${t.id}`}
                    className={`pill-btn amber ${hud.timeOfDay === t.id ? 'active' : ''}`}
                    onClick={() => engineRef.current?.applyTimeOfDay(t.id)}
                    title={t.label}
                  >
                    {t.icon}
                  </button>
                ))}
                <button
                  id="btn-camera"
                  className="pill-btn"
                  onClick={() => engineRef.current?.cycleCamera()}
                  title="Cycle camera (C)"
                >
                  <Camera size={14} />
                  <span className="dock-key">C</span>
                </button>
                <button
                  id="btn-showcase"
                  className="pill-btn"
                  onClick={() => engineRef.current?.cycleShowcase()}
                  title="3D Orbit Showcase: Car · Atal Setu · New Zuari (V)"
                >
                  <Rotate3d size={14} />
                  <span className="dock-key">V</span>
                </button>
                <button
                  id="btn-horn"
                  className={`pill-btn horn-btn ${hornPulse ? 'is-honking' : ''}`}
                  onClick={handleHorn}
                  title="Honk horn (H)"
                  aria-label="Honk horn"
                >
                  <Megaphone size={14} />
                  <span className="dock-key">H</span>
                </button>
              </div>
            </div>

            <div className="hud-keyhints" aria-label="Keyboard shortcuts">
              <span><kbd>V</kbd> Showcase</span>
              <span><kbd>F</kbd> Explore</span>
              <span><kbd>C</kbd> Camera</span>
              <span><kbd>P</kbd> Cruise</span>
              <span><kbd>H</kbd> Horn</span>
            </div>
          </div>

          <Minimap
            world={world}
            playerX={hud.x}
            playerZ={hud.z}
            headingDeg={hud.headingDeg}
            activeRoute={hud.activeRoute}
            landmarks={landmarks}
            discoveredIds={hud.discoveredIds}
            onTeleport={(x, z, label) => engineRef.current?.teleportTo(x, z, label)}
            onRouteTo={(name, x, z) => engineRef.current?.planRouteTo(name, x, z)}
          />

          <div className="touch-controls">
            <div className="touch-pad">
              <button
                className="touch-btn"
                aria-label="Steer left"
                onPointerDown={() => engineRef.current?.setTouchInput({ steer: 1 })}
                onPointerUp={() => engineRef.current?.setTouchInput({ steer: 0 })}
                onPointerLeave={() => engineRef.current?.setTouchInput({ steer: 0 })}
              >
                ◀
              </button>
              <button
                className="touch-btn"
                aria-label="Steer right"
                onPointerDown={() => engineRef.current?.setTouchInput({ steer: -1 })}
                onPointerUp={() => engineRef.current?.setTouchInput({ steer: 0 })}
                onPointerLeave={() => engineRef.current?.setTouchInput({ steer: 0 })}
              >
                ▶
              </button>
            </div>
            <div className="touch-pad">
              <button
                className="touch-btn touch-btn-drift"
                aria-label="Handbrake drift"
                onPointerDown={() => engineRef.current?.setTouchInput({ brake: true })}
                onPointerUp={() => engineRef.current?.setTouchInput({ brake: false })}
                onPointerLeave={() => engineRef.current?.setTouchInput({ brake: false })}
              >
                ⏣
              </button>
              <button
                className="touch-btn"
                aria-label="Reverse"
                onPointerDown={() => engineRef.current?.setTouchInput({ throttle: -1 })}
                onPointerUp={() => engineRef.current?.setTouchInput({ throttle: 0 })}
                onPointerLeave={() => engineRef.current?.setTouchInput({ throttle: 0 })}
              >
                ▼
              </button>
              <button
                className="touch-btn"
                aria-label="Accelerate and boost"
                onPointerDown={() => engineRef.current?.setTouchInput({ throttle: 1, boost: true })}
                onPointerUp={() => engineRef.current?.setTouchInput({ throttle: 0, boost: false })}
                onPointerLeave={() => engineRef.current?.setTouchInput({ throttle: 0, boost: false })}
              >
                ▲
              </button>
            </div>
          </div>

          <RoutesDrawer
            open={drawerOpen}
            onClose={() => setDrawerOpen(false)}
            landmarks={landmarks}
            discoveredIds={hud.discoveredIds}
            activeRoute={hud.activeRoute}
            leaderboard={leaderboard}
            savedRoutes={savedRoutes}
            onTeleport={(x, z, name) => engineRef.current?.teleportTo(x, z, name)}
            onRouteTo={(name, x, z) => engineRef.current?.planRouteTo(name, x, z)}
            onStartChallenge={handleStartChallenge}
            onSaveCurrentRoute={handleSaveCurrentRoute}
            onLoadSavedRoute={(sr) => engineRef.current?.loadSavedRoute(sr)}
            onDeleteSavedRoute={handleDeleteSavedRoute}
            onDeleteRun={handleDeleteRun}
            currentUserId={user?.uid}
          />
        </>
      )}

      {finishedRun && (
        <div className="finish-backdrop">
          <div className="finish-card glass-panel">
            <Trophy size={32} style={{ color: '#f59e0b', margin: '0 auto' }} />
            <h2>{finishedRun.status.title}</h2>
            <div className="finish-time">{formatTime(finishedRun.status.elapsedMs)}</div>
            <p className="empty-hint">
              Average speed {Math.round(finishedRun.status.avgSpeedKmh)} km/h · {finishedRun.vehicle}
            </p>
            {runError && (
              <p role="alert" style={{ color: '#fca5a5', fontSize: '12.5px' }}>
                {runError}
              </p>
            )}
            <div style={{ display: 'flex', gap: '8px', justifyContent: 'center' }}>
              <button
                id="btn-submit-run"
                className="hero-play-btn"
                style={{ padding: '10px 20px', fontSize: '14px' }}
                disabled={savingRun}
                onClick={handleSubmitFinishedRun}
              >
                {savingRun ? 'Verifying...' : 'Save to Leaderboard'}
              </button>
              <button
                className="action-chip glass-panel"
                onClick={() => setFinishedRun(null)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
