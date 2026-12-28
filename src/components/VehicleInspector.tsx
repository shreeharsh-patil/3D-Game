import { useState, type CSSProperties } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Eye,
  MonitorPlay,
  Navigation,
  Orbit,
  Share2,
  SquareArrowOutUpRight,
  Video,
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

const CAMERA_PRESETS: Array<{
  id: FollowCameraMode;
  label: string;
  icon: typeof Video;
}> = [
  { id: 'behind', label: 'Behind', icon: Navigation },
  { id: 'side', label: 'Side', icon: SquareArrowOutUpRight },
  { id: 'front', label: 'Front', icon: Eye },
  { id: 'above', label: 'Above', icon: MonitorPlay },
  { id: 'circle', label: 'Circle', icon: Orbit },
  { id: 'cab', label: 'Cab', icon: Video },
];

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
  const [alertOpen, setAlertOpen] = useState(true);

  const lightText = isLightTextNeeded(displayColor);
  const delayStatus = getDelayStatus(vehicle.delayMin);
  const progressPct = Math.max(0, Math.min(100, vehicle.progress * 100));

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
            Next: {vehicle.nextStopName}
            {vehicle.nextPlatform ? ` · ${vehicle.nextPlatform}` : ''}
          </div>
        </div>

        <div className="ovnl-facts">
          <div className="ovnl-fact">
            <span className="ovnl-fact-label">Speed</span>
            <strong className="ovnl-fact-value">
              {vehicle.speedKmh <= 1
                ? 'At stop'
                : `${Math.round(vehicle.speedKmh)} km/h`}
            </strong>
            <span className="ovnl-fact-sub">
              {vehicle.altM > 20 ? `${Math.round(vehicle.altM)} m alt` : vehicle.origin}
            </span>
          </div>
          <div className="ovnl-fact">
            <span className="ovnl-fact-label">Next stop</span>
            <strong className="ovnl-fact-value">{vehicle.nextStopTime}</strong>
            <span className="ovnl-fact-sub">
              {vehicle.nextPlatform || vehicle.nextStopName}
            </span>
          </div>
          <div className="ovnl-fact">
            <span className="ovnl-fact-label">Timetable</span>
            <strong className={`ovnl-fact-value ${delayStatus.className}`}>
              {delayStatus.label}
            </strong>
            <span className="ovnl-fact-sub">{delayStatus.sub}</span>
          </div>
        </div>

        {/* 60-tick horizontal journey progress ruler */}
        <div>
          <div
            className="ovnl-ruler"
            role="progressbar"
            aria-label="Journey progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progressPct)}
          >
            <div className="ovnl-ruler-track">
              <div
                className="ovnl-ruler-fill"
                style={{ width: `${progressPct}%`, background: displayColor }}
              />
            </div>
            {vehicle.stops.map((stop, idx) => {
              const pct = Math.max(0, Math.min(100, stop.fraction * 100));
              return (
                <b
                  key={`${stop.name}-${idx}`}
                  className={stop.status === 'passed' ? 'is-passed' : undefined}
                  style={{ left: `${pct}%`, cursor: onFlyToStop ? 'pointer' : undefined }}
                  title={`${stop.name} · ${stop.expectedTime}${stop.platform ? ` (${stop.platform})` : ''}`}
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
            <span>{vehicle.origin}</span>
            <span>{Math.round(progressPct)}%</span>
            <span>{vehicle.destination}</span>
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
          <button type="button" onClick={handleShare}>
            {copied ? <Check size={13} /> : <Share2 size={13} />}
            <span>{copied ? 'Copied' : 'Share'}</span>
          </button>
          <button type="button" onClick={onToggleTvMode}>
            <MonitorPlay size={13} />
            <span>TV view</span>
          </button>
        </div>

        <div>
          <div className="ovnl-section-label">Camera angle</div>
          <div className="ovnl-cams" role="group" aria-label="Camera position presets">
            {CAMERA_PRESETS.map((preset) => {
              const Icon = preset.icon;
              const active = followCamera === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  aria-pressed={active}
                  className={active ? 'is-active' : undefined}
                  onClick={() => onSelectCamera(preset.id)}
                >
                  <Icon size={12} />
                  <span>{preset.label}</span>
                </button>
              );
            })}
          </div>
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
                fontWeight: 700,
                fontSize: 12.5,
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <AlertTriangle size={14} />
                Service advisory
              </span>
              {alertOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
            {alertOpen ? <div>{vehicle.alertText}</div> : null}
          </div>
        ) : null}

        {vehicle.stops.length > 0 ? (
          <div>
            <div className="ovnl-section-label">Stops &amp; timetable</div>
            <div className="ovnl-stops" style={{ '--c': displayColor } as CSSProperties}>
              {vehicle.stops.map((stop, idx) => (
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
                  {stop.platform ? (
                    <span className="ovnl-platform">{stop.platform}</span>
                  ) : (
                    <span />
                  )}
                </div>
              ))}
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
