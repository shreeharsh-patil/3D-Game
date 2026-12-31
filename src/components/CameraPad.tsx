import { useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  HelpCircle,
  Minus,
  Plus,
  RotateCcw,
  RotateCw,
} from 'lucide-react';

export interface CameraPadProps {
  dragMode: 'move' | 'turn';
  bearingDeg: number;
  onChangeDragMode: (mode: 'move' | 'turn') => void;
  onPan: (dx: number, dy: number) => void;
  onTilt: (deltaDeg: number) => void;
  onRotate: (deltaDeg: number) => void;
  onResetNorth: () => void;
  onZoom: (delta: number) => void;
}

const HELP_ROWS: Array<{ keyLabel: string; desc: string }> = [
  { keyLabel: 'Drag', desc: 'Pan or orbit view' },
  { keyLabel: 'Right-drag', desc: 'Tilt & rotate 3D' },
  { keyLabel: 'Scroll', desc: 'Zoom in / out' },
  { keyLabel: '/', desc: 'Search Goa transit' },
  { keyLabel: '2 / 3', desc: 'Switch 2D / 3D' },
  { keyLabel: 'H', desc: 'Hide / show UI' },
  { keyLabel: 'Esc', desc: 'Stop follow / exit TV' },
];

export function CameraPad({
  dragMode,
  bearingDeg,
  onChangeDragMode,
  onPan,
  onTilt,
  onRotate,
  onResetNorth,
  onZoom,
}: CameraPadProps) {
  const [helpOpen, setHelpOpen] = useState(false);
  const repeatRef = useRef<number | null>(null);
  const dialDragRef = useRef<{
    active: boolean;
    moved: boolean;
    lastX: number;
  }>({ active: false, moved: false, lastX: 0 });
  const padRef = useRef<HTMLDivElement | null>(null);

  const stopRepeat = () => {
    if (repeatRef.current !== null) {
      window.clearInterval(repeatRef.current);
      repeatRef.current = null;
    }
  };

  useEffect(() => {
    return stopRepeat;
  }, []);

  useEffect(() => {
    if (!helpOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!padRef.current?.contains(e.target as Node)) {
        setHelpOpen(false);
      }
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [helpOpen]);

  const startHold = (action: () => void) => {
    stopRepeat();
    action();
    repeatRef.current = window.setInterval(action, 90);
  };

  const handleUp = () => {
    if (dragMode === 'turn') onTilt(7);
    else onPan(0, -110);
  };

  const handleDown = () => {
    if (dragMode === 'turn') onTilt(-7);
    else onPan(0, 110);
  };

  const handleLeft = () => {
    if (dragMode === 'turn') onRotate(-14);
    else onPan(-110, 0);
  };

  const handleRight = () => {
    if (dragMode === 'turn') onRotate(14);
    else onPan(110, 0);
  };

  const handleDialDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    dialDragRef.current = { active: true, moved: false, lastX: e.clientX };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleDialMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!dialDragRef.current.active) return;
    const dx = e.clientX - dialDragRef.current.lastX;
    if (Math.abs(dx) > 2) {
      dialDragRef.current.moved = true;
      dialDragRef.current.lastX = e.clientX;
      onRotate(dx * 0.9);
    }
  };

  const handleDialUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const wasMoved = dialDragRef.current.moved;
    dialDragRef.current.active = false;
    dialDragRef.current.moved = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if capture already released.
    }
    if (!wasMoved) {
      onResetNorth();
    }
  };

  return (
    <div ref={padRef} className="ovnl-pad" aria-label="Camera controls">
      <div className="ovnl-seg" role="group" aria-label="Drag mode">
        <button
          type="button"
          className={dragMode === 'move' ? 'is-active' : undefined}
          aria-pressed={dragMode === 'move'}
          onClick={() => onChangeDragMode('move')}
        >
          Move
        </button>
        <button
          type="button"
          className={dragMode === 'turn' ? 'is-active' : undefined}
          aria-pressed={dragMode === 'turn'}
          onClick={() => onChangeDragMode('turn')}
        >
          Turn
        </button>
      </div>

      <div className="ovnl-pad-grid">
        <button
          type="button"
          className="ovnl-pad-btn ovnl-pad-up"
          aria-label={dragMode === 'turn' ? 'Tilt camera up' : 'Pan north'}
          title={dragMode === 'turn' ? 'Tilt up' : 'Move up'}
          onPointerDown={() => startHold(handleUp)}
          onPointerUp={stopRepeat}
          onPointerLeave={stopRepeat}
          onPointerCancel={stopRepeat}
        >
          <ChevronUp size={15} />
        </button>

        <button
          type="button"
          className="ovnl-pad-btn ovnl-pad-left"
          aria-label={dragMode === 'turn' ? 'Turn camera left' : 'Pan west'}
          title={dragMode === 'turn' ? 'Turn left' : 'Move left'}
          onPointerDown={() => startHold(handleLeft)}
          onPointerUp={stopRepeat}
          onPointerLeave={stopRepeat}
          onPointerCancel={stopRepeat}
        >
          {dragMode === 'turn' ? <RotateCcw size={15} /> : <ChevronLeft size={16} />}
        </button>

        <button
          type="button"
          className="ovnl-dial"
          aria-label={`Compass bearing ${Math.round(((bearingDeg % 360) + 360) % 360)} degrees. Click to reset north or drag to rotate.`}
          title="Click to face North · Drag to rotate"
          onPointerDown={handleDialDown}
          onPointerMove={handleDialMove}
          onPointerUp={handleDialUp}
          onPointerCancel={handleDialUp}
        >
          <span
            className="ovnl-dial-ring"
            style={{ '--bearing': `${-bearingDeg}deg` } as CSSProperties}
            aria-hidden="true"
          >
            <span className="ovnl-dial-n">N</span>
            <span className="ovnl-dial-tick" />
          </span>
        </button>

        <button
          type="button"
          className="ovnl-pad-btn ovnl-pad-right"
          aria-label={dragMode === 'turn' ? 'Turn camera right' : 'Pan east'}
          title={dragMode === 'turn' ? 'Turn right' : 'Move right'}
          onPointerDown={() => startHold(handleRight)}
          onPointerUp={stopRepeat}
          onPointerLeave={stopRepeat}
          onPointerCancel={stopRepeat}
        >
          {dragMode === 'turn' ? <RotateCw size={15} /> : <ChevronRight size={16} />}
        </button>

        <button
          type="button"
          className="ovnl-pad-btn ovnl-pad-down"
          aria-label={dragMode === 'turn' ? 'Tilt camera down' : 'Pan south'}
          title={dragMode === 'turn' ? 'Tilt down' : 'Move down'}
          onPointerDown={() => startHold(handleDown)}
          onPointerUp={stopRepeat}
          onPointerLeave={stopRepeat}
          onPointerCancel={stopRepeat}
        >
          <ChevronDown size={15} />
        </button>
      </div>

      <div className="ovnl-pad-zoom">
        <button
          type="button"
          aria-label="Zoom out"
          title="Zoom out"
          onClick={() => onZoom(-0.85)}
        >
          <Minus size={14} />
        </button>
        <button
          type="button"
          aria-label="Controls help"
          aria-expanded={helpOpen}
          title="Controls & shortcuts"
          onClick={() => setHelpOpen((prev) => !prev)}
        >
          <HelpCircle size={14} />
        </button>
        <button
          type="button"
          aria-label="Zoom in"
          title="Zoom in"
          onClick={() => onZoom(0.85)}
        >
          <Plus size={14} />
        </button>
      </div>

      {helpOpen ? (
        <div className="ovnl-pad-help" role="tooltip">
          <div className="ovnl-pop-title">Map controls</div>
          {HELP_ROWS.map((row) => (
            <div key={row.keyLabel} className="ovnl-pad-help-row">
              <span>{row.desc}</span>
              <kbd>{row.keyLabel}</kbd>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
