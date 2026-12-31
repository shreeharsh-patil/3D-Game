import { useMemo, useState, type CSSProperties } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  MonitorPlay,
  Share2,
  X,
} from 'lucide-react';
import type { FollowCameraMode, LiveVehicle } from '../types/transit';
import { VehicleStageCanvas } from './VehicleStageCanvas';

export interface VehicleInspectorProps {
  vehicle: LiveVehicle;
  displayColor: string;
  followCamera: FollowCameraMode;
  nightFactor?: number;
  onSelectCamera: (mode: FollowCameraMode) => void;
  onStopFollowing: () => void;
  onToggleTvMode: () => void;
  onFlyToStop?: (lat: number, lon: number) => void;
  onNotify?: (msg: string) => void;
}

const CAMERA_PRESETS: Array<{ id: FollowCameraMode; label: string }> = [
  { id: 'behind', label: 'Behind' },
  { id: 'side', label: 'Side' },
  { id: 'front', label: 'Front' },
  { id: 'above', label: 'Above' },
  { id: 'circle', label: 'Circle' },
  { id: 'cab', label: 'Cab' },
];

const COMPASS_DIR_MAP: Record<string, string> = {
  N: 'Northbound',
  S: 'Southbound',
  E: 'Eastbound',
  W: 'Westbound',
};

function formatPlatformSub(raw: string, mode: LiveVehicle['mode']): string {
  const v = (raw || '').trim();
  if (!v) return '';
  if (COMPASS_DIR_MAP[v]) return COMPASS_DIR_MAP[v];
  if (/^\d+$/.test(v)) return mode === 'train' ? `Platform ${v}` : `Bay ${v}`;
  return v;
}

function formatPlatformBadge(raw: string, mode: LiveVehicle['mode']): string {
  const v = (raw || '').trim();
  if (!v || COMPASS_DIR_MAP[v]) return '';
  if (/^\d+$/.test(v)) return mode === 'train' ? `P${v}` : `B${v}`;
  return v;
}

function isLightTextNeeded(hex: string): boolean {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 <= 0.55;
}

function getDelayStatus(delayMin: number): {
  label: string;
  sub: string;
  className: string;
} {
  if (delayMin <= 0) {
    return { label: 'On time', sub: 'Running smoothly', className: 'is-ok' };
  }
  if (delayMin < 5) {
    return {
      label: `+${delayMin} min`,
      sub: 'Slightly late',
      className: 'is-late',
    };
  }
  return {
    label: `+${delayMin} min`,
    sub: 'Delayed',
    className: 'is-vlate',
  };
}

export function VehicleInspector({
  vehicle,
  displayColor,
  followCamera,
  nightFactor = 0.15,
  onSelectCamera,
  onStopFollowing,
  onToggleTvMode,
  onFlyToStop,
  onNotify,
}: VehicleInspectorProps) {
  const [copied, setCopied] = useState(false);
  const [alertOpen, setAlertOpen] = useState(false);
  const [showEarlier, setShowEarlier] = useState(false);

  const lightText = isLightTextNeeded(displayColor);
  const delayStatus = getDelayStatus(vehicle.delayMin);
  const progressPct = Math.max(0, Math.min(100, vehicle.progress * 100));
  const nextPlatformText = formatPlatformSub(vehicle.nextPlatform, vehicle.mode);
  const firstStopTime = vehicle.stops[0]?.expectedTime ?? '';
  const lastStopTime = vehicle.stops[vehicle.stops.length - 1]?.expectedTime ?? '';

  const { earlierStops, remainingStops } = useMemo(() => {
    const passed = vehicle.stops.filter((s) => s.status === 'passed');
    const rest = vehicle.stops.filter((s) => s.status !== 'passed');
    if (passed.length <= 1) {
      return { earlierStops: [], remainingStops: vehicle.stops };
    }
    return {
      earlierStops: passed.slice(0, passed.length - 1),
      remainingStops: [passed[passed.length - 1], ...rest],
    };
  }, [vehicle.stops]);

  const handleShare = async () => {
    const shareUrl = `${window.location.origin}${window.location.pathname}#trip=${encodeURIComponent(vehicle.id)}`;
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
        ok = true;
      }
    } catch {
      ok = false;
    }

    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = shareUrl;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        ok = true;
      } catch {
        ok = false;
      }
    }

    if (ok) {
      setCopied(true);
      onNotify?.(`Copied link for ${vehicle.code}`);
      window.setTimeout(() => setCopied(false), 1800);
    } else {
      onNotify?.(shareUrl);
    }
  };

  return (
    <aside
      id="panel"
      className="ovnl-panel"
      aria-label={`Live details for ${vehicle.routeName} ${vehicle.code}`}
      style={{ '--c': displayColor } as CSSProperties}
    >
      <VehicleStageCanvas
        mode={vehicle.mode}
        variant={vehicle.variant}
        color={displayColor}
        speedKmh={vehicle.speedKmh}
        label={`${vehicle.routeName} ${vehicle.code}`}
        nightFactor={nightFactor}
      />

      <button
        type="button"
        className="ovnl-panel-close"
        onClick={onStopFollowing}
        aria-label="Close vehicle inspector"
        title="Stop following (Esc)"
      >
        <X size={16} />
      </button>

      <div className="ovnl-panel-scroll">
        <div className="ovnl-panel-head">
          <div className="ovnl-panel-meta">
            <span
              className={`ovnl-badge${lightText ? ' is-light-text' : ''}`}
              data-mode={vehicle.mode}
              style={{ '--c': displayColor } as CSSProperties}
            >
              {vehicle.code}
            </span>
            <span>
              {vehicle.routeName} · {vehicle.operator}
            </span>
          </div>

          <h2 className="ovnl-dest">To {vehicle.destination}</h2>
          <div className="ovnl-subline">
            Next stop: {vehicle.nextStopName}
            {nextPlatformText ? ` · ${nextPlatformText}` : ''}
          </div>
        </div>

        {/* OVNL 60-tick horizontal journey progress ruler */}
        <div>
          <div
            className="ovnl-ruler"
            role="progressbar"
            aria-label="Journey progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progressPct)}
            style={{ '--at': `${progressPct}%` } as CSSProperties}
          >
            <div className="ovnl-ruler-done" aria-hidden="true" />
            {vehicle.stops.map((stop, idx) => {
              const pct = Math.max(0, Math.min(100, stop.fraction * 100));
              return (
                <b
                  key={`${stop.name}-${idx}`}
                  className={stop.status === 'passed' ? 'is-passed' : undefined}
                  style={{ left: `${pct}%`, cursor: onFlyToStop ? 'pointer' : undefined }}
                  title={`${stop.name} · ${stop.expectedTime}${formatPlatformSub(stop.platform, vehicle.mode) ? ` (${formatPlatformSub(stop.platform, vehicle.mode)})` : ''}`}
                  onClick={() => onFlyToStop?.(stop.lat, stop.lon)}
                />
              );
            })}
            <em
              style={{ left: `${progressPct}%`, background: displayColor }}
              title={`${vehicle.code} (${Math.round(progressPct)}%)`}
            />
          </div>
          <div className="ovnl-ruler-labels">
            <span>
              {vehicle.origin}
              {firstStopTime ? `  ${firstStopTime}` : ''}
            </span>
            <span>
              {vehicle.destination}
              {lastStopTime ? `  ${lastStopTime}` : ''}
            </span>
          </div>
        </div>

        <div className="ovnl-facts">
          <div className="ovnl-fact">
            <strong className="ovnl-fact-value">
              {vehicle.speedKmh <= 1
                ? 'At stop'
                : `${Math.round(vehicle.speedKmh)} km/h`}
            </strong>
            <span className="ovnl-fact-label">Speed</span>
          </div>
          <div className="ovnl-fact">
            <strong className="ovnl-fact-value">{vehicle.nextStopTime}</strong>
            <span className="ovnl-fact-label">Next stop</span>
          </div>
          <div className="ovnl-fact">
            <strong className={`ovnl-fact-value ${delayStatus.className}`}>
              {delayStatus.label}
            </strong>
            <span className="ovnl-fact-label">Delay</span>
          </div>
        </div>

        <div className="ovnl-panel-actions">
          <button
            type="button"
            className="primary"
            onClick={onStopFollowing}
          >
            Stop following
          </button>
          <button
            type="button"
            className="ovnl-icon-act"
            onClick={handleShare}
            aria-label={copied ? 'Link copied' : 'Share vehicle link'}
            title={copied ? 'Copied' : 'Share link'}
          >
            {copied ? <Check size={16} /> : <Share2 size={16} />}
          </button>
          <button
            type="button"
            className="ovnl-icon-act"
            onClick={onToggleTvMode}
            aria-label="Open TV view"
            title="TV view"
          >
            <MonitorPlay size={16} />
          </button>
        </div>

        <div className="ovnl-cams" role="group" aria-label="Camera position presets">
          {CAMERA_PRESETS.map((preset) => {
            const active = followCamera === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                aria-pressed={active}
                className={active ? 'is-active' : undefined}
                onClick={() => onSelectCamera(preset.id)}
              >
                {preset.label}
              </button>
            );
          })}
        </div>

        {vehicle.alertText ? (
          <div className="ovnl-alert-inline">
            <button
              type="button"
              aria-expanded={alertOpen}
              onClick={() => setAlertOpen((prev) => !prev)}
              style={{
                width: '100%',
                justifyContent: 'space-between',
                fontWeight: 650,
                fontSize: 13.5,
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                <AlertTriangle size={14} />
                Service advisory
              </span>
              {alertOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
            {alertOpen ? <div>{vehicle.alertText}</div> : null}
          </div>
        ) : null}

        {vehicle.stops.length > 0 ? (
          <div className="ovnl-stops-wrap">
            <div className="ovnl-stops-head">
              <span className="ovnl-section-label">Stops</span>
            </div>
            {earlierStops.length > 0 ? (
              <button
                type="button"
                className="ovnl-earlier-toggle"
                onClick={() => setShowEarlier((prev) => !prev)}
              >
                {showEarlier ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                <span>
                  {showEarlier
                    ? `Hide ${earlierStops.length} earlier stops`
                    : `${earlierStops.length} earlier ${earlierStops.length === 1 ? 'stop' : 'stops'}`}
                </span>
              </button>
            ) : null}
            <div className="ovnl-stops" style={{ '--c': displayColor } as CSSProperties}>
              {(showEarlier ? vehicle.stops : remainingStops).map((stop, idx) => {
                const badgeText = formatPlatformBadge(stop.platform, vehicle.mode);
                return (
                  <div
                    key={`${stop.name}-${idx}`}
                    className={`ovnl-stop is-${stop.status}`}
                    style={{ cursor: onFlyToStop ? 'pointer' : undefined }}
                    onClick={() => onFlyToStop?.(stop.lat, stop.lon)}
                  >
                    <span className="ovnl-stop-time">
                      <span>{stop.expectedTime}</span>
                      {stop.delayMin > 0 ? (
                        <small className={stop.delayMin >= 5 ? 'is-vlate' : 'is-late'}>
                          +{stop.delayMin}
                        </small>
                      ) : null}
                    </span>
                    <span className="ovnl-stop-node" aria-hidden="true">
                      <span className="ovnl-stop-dot" />
                    </span>
                    <span className="ovnl-stop-name">{stop.name}</span>
                    {badgeText ? (
                      <span className="ovnl-platform">{badgeText}</span>
                    ) : (
                      <span />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        <div className="ovnl-specs">
          <h3>About this vehicle</h3>
          <dl className="ovnl-specs-grid">
            <div className="ovnl-spec-item">
              <dt className="ovnl-spec-k">Model</dt>
              <dd className="ovnl-spec-v">{vehicle.specs.model}</dd>
            </div>
            <div className="ovnl-spec-item">
              <dt className="ovnl-spec-k">Maker</dt>
              <dd className="ovnl-spec-v">{vehicle.specs.maker}</dd>
            </div>
            <div className="ovnl-spec-item">
              <dt className="ovnl-spec-k">Built</dt>
              <dd className="ovnl-spec-v">{vehicle.specs.built}</dd>
            </div>
            <div className="ovnl-spec-item">
              <dt className="ovnl-spec-k">Length</dt>
              <dd className="ovnl-spec-v">{vehicle.specs.lengthM} m</dd>
            </div>
            <div className="ovnl-spec-item">
              <dt className="ovnl-spec-k">Seats</dt>
              <dd className="ovnl-spec-v">{vehicle.specs.seats.toLocaleString()}</dd>
            </div>
            <div className="ovnl-spec-item">
              <dt className="ovnl-spec-k">Top speed</dt>
              <dd className="ovnl-spec-v">{vehicle.specs.topSpeedKmh} km/h</dd>
            </div>
            <div className="ovnl-spec-item" style={{ gridColumn: '1 / -1' }}>
              <dt className="ovnl-spec-k">Drive</dt>
              <dd className="ovnl-spec-v">{vehicle.specs.drive}</dd>
            </div>
          </dl>
          {vehicle.specs.description ? (
            <p className="ovnl-alert-summary">{vehicle.specs.description}</p>
          ) : null}
          <p className="ovnl-source-note">{vehicle.sourceNote}</p>
        </div>
      </div>
    </aside>
  );
}
