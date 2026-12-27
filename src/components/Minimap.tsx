import React, { useEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2, Navigation, Compass } from 'lucide-react';
import type { GoaWorldData } from '../game/goaData';
import type { ActiveRouteInfo, GoaPlace } from '../types/goa';

interface MinimapProps {
  world: GoaWorldData | null;
  playerX: number;
  playerZ: number;
  headingDeg: number;
  activeRoute: ActiveRouteInfo | null;
  landmarks: GoaPlace[];
  discoveredIds: string[];
  onTeleport: (x: number, z: number, label?: string) => void;
  onRouteTo: (name: string, x: number, z: number) => void;
}

export const Minimap: React.FC<MinimapProps> = ({
  world,
  playerX,
  playerZ,
  headingDeg,
  activeRoute,
  landmarks,
  discoveredIds,
  onTeleport,
  onRouteTo,
}) => {
  const [expanded, setExpanded] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bgImgRef = useRef<HTMLImageElement | null>(null);
  const [bgReady, setBgReady] = useState(false);
  const [actionMode, setActionMode] = useState<'teleport' | 'route'>('teleport');

  useEffect(() => {
    const img = new Image();
    img.src = '/data/goa-minimap.webp';
    img.onload = () => {
      bgImgRef.current = img;
      setBgReady(true);
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !world) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    const { xMin, xMax, zMin, zMax } = world.meta.world;
    const toPx = (wx: number, wz: number): [number, number] => [
      ((wx - xMin) / (xMax - xMin)) * w,
      ((wz - zMin) / (zMax - zMin)) * h,
    ];

    ctx.clearRect(0, 0, w, h);

    if (bgImgRef.current && bgReady) {
      ctx.drawImage(bgImgRef.current, 0, 0, w, h);
      ctx.fillStyle = 'rgba(10, 22, 30, 0.22)';
      ctx.fillRect(0, 0, w, h);
    } else {
      ctx.fillStyle = '#0e3044';
      ctx.fillRect(0, 0, w, h);
    }

    // Draw real OSM major road network
    ctx.lineCap = 'round';
    for (let i = 0; i < world.majorRoads.length; i++) {
      const rd = world.majorRoads[i];
      const p = rd.p;
      if (p.length < 4) continue;
      ctx.strokeStyle =
        rd.c <= 1
          ? 'rgba(245, 193, 94, 0.9)'
          : rd.c === 2
            ? 'rgba(235, 240, 245, 0.7)'
            : 'rgba(195, 212, 220, 0.35)';
      ctx.lineWidth = expanded ? (rd.c <= 1 ? 2.1 : rd.c === 2 ? 1.4 : 0.8) : rd.c <= 1 ? 1.2 : 0.6;
      ctx.beginPath();
      const [sx, sy] = toPx(p[0], p[1]);
      ctx.moveTo(sx, sy);
      for (let j = 2; j < p.length; j += 2) {
        const [px, py] = toPx(p[j], p[j + 1]);
        ctx.lineTo(px, py);
      }
      ctx.stroke();
    }

    // Active GPS route ribbon
    if (activeRoute && activeRoute.points.length >= 2) {
      ctx.strokeStyle = '#14b8a6';
      ctx.lineWidth = expanded ? 3.8 : 2.5;
      ctx.beginPath();
      const [rx0, ry0] = toPx(activeRoute.points[0][0], activeRoute.points[0][1]);
      ctx.moveTo(rx0, ry0);
      for (let i = 1; i < activeRoute.points.length; i++) {
        const [rx, ry] = toPx(activeRoute.points[i][0], activeRoute.points[i][1]);
        ctx.lineTo(rx, ry);
      }
      ctx.stroke();
    }

    // Iconic Goa landmarks
    const discSet = new Set(discoveredIds);
    for (const lm of landmarks) {
      const [lx, ly] = toPx(lm.x, lm.z);
      ctx.beginPath();
      ctx.arc(lx, ly, expanded ? 4.2 : 2.2, 0, Math.PI * 2);
      ctx.fillStyle = discSet.has(lm.name) ? '#14b8a6' : '#f59e0b';
      ctx.fill();
      if (expanded) {
        ctx.strokeStyle = 'rgba(10, 18, 24, 0.9)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.font = '600 10px "DM Sans", sans-serif';
        ctx.fillStyle = '#f8fafc';
        ctx.fillText(lm.name.replace(' Beach', '').replace(' Bridge', ''), lx + 6, ly + 3);
      }
    }

    // Player chevron
    const [px, py] = toPx(playerX, playerZ);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate((headingDeg * Math.PI) / 180);
    ctx.beginPath();
    ctx.moveTo(0, expanded ? 10 : 7);
    ctx.lineTo(expanded ? -6.5 : -4.8, expanded ? -6 : -4.5);
    ctx.lineTo(0, expanded ? -3 : -2);
    ctx.lineTo(expanded ? 6.5 : 4.8, expanded ? -6 : -4.5);
    ctx.closePath();
    ctx.fillStyle = '#fb7185';
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  }, [world, playerX, playerZ, headingDeg, activeRoute, landmarks, discoveredIds, bgReady, expanded]);

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!world || !expanded) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const u = (e.clientX - rect.left) / rect.width;
    const v = (e.clientY - rect.top) / rect.height;
    const { xMin, xMax, zMin, zMax } = world.meta.world;
    const wx = xMin + u * (xMax - xMin);
    const wz = zMin + v * (zMax - zMin);
    if (actionMode === 'route') {
      onRouteTo('Custom Pin', wx, wz);
    } else {
      onTeleport(wx, wz, 'Map Pin');
    }
  };

  if (expanded) {
    return (
      <div className="map-modal-backdrop" onClick={() => setExpanded(false)}>
        <div className="map-modal glass-panel" onClick={(e) => e.stopPropagation()}>
          <div className="map-modal-header">
            <div className="map-modal-title">
              <Compass size={18} />
              <span>All Goa Routes Map</span>
              <span className="map-badge">25,223 real roads</span>
            </div>
            <div className="map-modal-actions">
              <button
                className={`pill-btn ${actionMode === 'teleport' ? 'active' : ''}`}
                onClick={() => setActionMode('teleport')}
              >
                Click to Teleport
              </button>
              <button
                className={`pill-btn ${actionMode === 'route' ? 'active' : ''}`}
                onClick={() => setActionMode('route')}
              >
                <Navigation size={13} /> Click to Route
              </button>
              <button className="icon-btn" onClick={() => setExpanded(false)} aria-label="Collapse map">
                <Minimize2 size={16} />
              </button>
            </div>
          </div>
          <div className="map-modal-body">
            <canvas
              ref={canvasRef}
              width={640}
              height={850}
              className="map-canvas-expanded"
              onClick={handleCanvasClick}
            />
          </div>
          <div className="map-modal-footer">
            <span>Yellow: NH Highways · White: Primary Routes · Amber Pins: Landmarks · Teal: Active Route / Discovered</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="minimap-shell glass-panel" onClick={() => setExpanded(true)} title="Click to expand full Goa map">
      <canvas ref={canvasRef} width={168} height={224} className="minimap-canvas" />
      <button
        className="minimap-expand-btn"
        onClick={(e) => {
          e.stopPropagation();
          setExpanded(true);
        }}
        aria-label="Expand full Goa map"
      >
        <Maximize2 size={13} />
      </button>
    </div>
  );
};
