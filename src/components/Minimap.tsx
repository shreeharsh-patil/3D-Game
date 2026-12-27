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
  const staticLayerRef = useRef<HTMLCanvasElement | null>(null);
  const staticKeyRef = useRef<string>('');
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

    // Cache static satellite/bathymetry backdrop + OSM major road network
    const cacheKey = `${w}x${h}:${expanded ? 1 : 0}:${bgReady ? 1 : 0}:${world.majorRoads.length}`;
    if (!staticLayerRef.current || staticKeyRef.current !== cacheKey) {
      const off = document.createElement('canvas');
      off.width = w;
      off.height = h;
      const octx = off.getContext('2d');
      if (octx) {
        if (bgImgRef.current && bgReady) {
          octx.drawImage(bgImgRef.current, 0, 0, w, h);
          octx.fillStyle = 'rgba(8, 20, 28, 0.28)';
          octx.fillRect(0, 0, w, h);
        } else {
          octx.fillStyle = '#0c2738';
          octx.fillRect(0, 0, w, h);
        }

        // Subtle inner edge vignette for crisp HUD contrast
        const vig = octx.createRadialGradient(w * 0.5, h * 0.5, Math.min(w, h) * 0.34, w * 0.5, h * 0.5, Math.max(w, h) * 0.68);
        vig.addColorStop(0, 'rgba(6, 16, 24, 0)');
        vig.addColorStop(1, 'rgba(4, 12, 18, 0.48)');
        octx.fillStyle = vig;
        octx.fillRect(0, 0, w, h);

        // Real OSM major road network
        octx.lineCap = 'round';
        octx.lineJoin = 'round';
        for (let i = 0; i < world.majorRoads.length; i++) {
          const rd = world.majorRoads[i];
          const p = rd.p;
          if (p.length < 4) continue;
          octx.strokeStyle =
            rd.c <= 1
              ? 'rgba(245, 196, 98, 0.92)'
              : rd.c === 2
                ? 'rgba(235, 242, 248, 0.72)'
                : 'rgba(182, 206, 218, 0.34)';
          octx.lineWidth = expanded
            ? rd.c <= 1
              ? 2.2
              : rd.c === 2
                ? 1.4
                : 0.85
            : rd.c <= 1
              ? 2.0
              : rd.c === 2
                ? 1.15
                : 0.6;
          octx.beginPath();
          const [sx, sy] = toPx(p[0], p[1]);
          octx.moveTo(sx, sy);
          for (let j = 2; j < p.length; j += 2) {
            const [px, py] = toPx(p[j], p[j + 1]);
            octx.lineTo(px, py);
          }
          octx.stroke();
        }
      }
      staticLayerRef.current = off;
      staticKeyRef.current = cacheKey;
    }

    ctx.clearRect(0, 0, w, h);
    if (staticLayerRef.current) {
      ctx.drawImage(staticLayerRef.current, 0, 0);
    }

    const pulse = 0.5 + 0.5 * Math.sin(performance.now() * 0.005);

    // Glowing active GPS route ribbon + animated destination checkpoint pulse
    if (activeRoute && activeRoute.points.length >= 2) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      const [rx0, ry0] = toPx(activeRoute.points[0][0], activeRoute.points[0][1]);
      ctx.moveTo(rx0, ry0);
      for (let i = 1; i < activeRoute.points.length; i++) {
        const [rx, ry] = toPx(activeRoute.points[i][0], activeRoute.points[i][1]);
        ctx.lineTo(rx, ry);
      }
      // Outer soft emerald-teal glow halo
      ctx.strokeStyle = 'rgba(20, 184, 166, 0.36)';
      ctx.lineWidth = expanded ? 10 : 8.5;
      ctx.stroke();
      // Mid bright ribbon
      ctx.strokeStyle = '#14b8a6';
      ctx.lineWidth = expanded ? 4.2 : 3.8;
      ctx.stroke();
      // Crisp luminous core dash
      ctx.strokeStyle = 'rgba(240, 253, 250, 0.88)';
      ctx.lineWidth = expanded ? 1.5 : 1.3;
      ctx.setLineDash(expanded ? [6, 8] : [5, 7]);
      ctx.lineDashOffset = -((performance.now() * 0.025) % 14);
      ctx.stroke();
      ctx.restore();

      // Pulsing destination / checkpoint ring
      const lastPt = activeRoute.points[activeRoute.points.length - 1];
      const [dx, dy] = toPx(lastPt[0], lastPt[1]);
      const outerR = (expanded ? 8 : 6.5) + pulse * (expanded ? 7 : 5.5);
      ctx.beginPath();
      ctx.arc(dx, dy, outerR, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(45, 212, 191, ${(0.78 - pulse * 0.5).toFixed(2)})`;
      ctx.lineWidth = expanded ? 2 : 1.8;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(dx, dy, expanded ? 4.8 : 3.8, 0, Math.PI * 2);
      ctx.fillStyle = '#2dd4bf';
      ctx.fill();
      ctx.strokeStyle = '#042f2e';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }

    // Iconic Goa landmarks
    const discSet = new Set(discoveredIds);
    for (const lm of landmarks) {
      const [lx, ly] = toPx(lm.x, lm.z);
      const isDisc = discSet.has(lm.name);
      ctx.beginPath();
      ctx.arc(lx, ly, expanded ? 4.4 : 3.4, 0, Math.PI * 2);
      ctx.fillStyle = isDisc ? '#14b8a6' : '#f59e0b';
      ctx.fill();
      ctx.strokeStyle = 'rgba(6, 16, 24, 0.88)';
      ctx.lineWidth = expanded ? 1.3 : 1.1;
      ctx.stroke();
      if (expanded) {
        ctx.font = '600 10.5px "DM Sans", sans-serif';
        ctx.fillStyle = 'rgba(4, 10, 16, 0.85)';
        const label = lm.name.replace(' Beach', '').replace(' Bridge', '');
        ctx.fillText(label, lx + 7, ly + 4);
        ctx.fillStyle = '#f8fafc';
        ctx.fillText(label, lx + 6, ly + 3);
      }
    }

    // Compact subtle North-up compass ring (top-left of minimap)
    if (!expanded) {
      const rCx = 28;
      const rCy = 32;
      const rRad = 14;
      ctx.save();
      ctx.beginPath();
      ctx.arc(rCx, rCy, rRad + 3, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(6, 18, 26, 0.72)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(236, 224, 204, 0.24)';
      ctx.lineWidth = 1.25;
      ctx.stroke();

      // Static North-up cardinal ticks (N highlighted in amber)
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        const inner = i % 2 === 0 ? rRad - 3.2 : rRad - 1.5;
        ctx.beginPath();
        ctx.moveTo(rCx + Math.sin(a) * inner, rCy - Math.cos(a) * inner);
        ctx.lineTo(rCx + Math.sin(a) * (rRad + 0.5), rCy - Math.cos(a) * (rRad + 0.5));
        ctx.strokeStyle = i === 0 ? '#f59e0b' : 'rgba(236, 224, 204, 0.35)';
        ctx.lineWidth = i === 0 ? 1.8 : 1;
        ctx.stroke();
      }

      // Live vehicle heading pointer inside the North-up compass ring
      ctx.translate(rCx, rCy);
      ctx.rotate((headingDeg * Math.PI) / 180);
      ctx.beginPath();
      ctx.moveTo(0, -9.5);
      ctx.lineTo(-2.8, 2.2);
      ctx.lineTo(0, -0.2);
      ctx.lineTo(2.8, 2.2);
      ctx.closePath();
      ctx.fillStyle = '#14b8a6';
      ctx.fill();
      ctx.restore();

      ctx.font = '800 9px "Outfit", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#f59e0b';
      ctx.strokeStyle = 'rgba(4, 12, 18, 0.9)';
      ctx.lineWidth = 2.4;
      ctx.strokeText('N', rCx, rCy - rRad - 8);
      ctx.fillText('N', rCx, rCy - rRad - 8);
      ctx.textAlign = 'start';
      ctx.textBaseline = 'alphabetic';
    }

    // Player heading sight cone + North-up chevron (0° = UP / North = -Z)
    const [px, py] = toPx(playerX, playerZ);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate((headingDeg * Math.PI) / 180);

    // Subtle forward FOV cone
    const coneLen = expanded ? 36 : 30;
    const coneGrad = ctx.createRadialGradient(0, 0, 2, 0, 0, coneLen);
    coneGrad.addColorStop(0, 'rgba(20, 184, 166, 0.42)');
    coneGrad.addColorStop(1, 'rgba(20, 184, 166, 0)');
    ctx.fillStyle = coneGrad;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, coneLen, -Math.PI * 0.68, -Math.PI * 0.32);
    ctx.closePath();
    ctx.fill();

    // Soft glowing position halo
    ctx.beginPath();
    ctx.arc(0, 0, expanded ? 12 : 11, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(251, 113, 133, 0.24)';
    ctx.fill();

    // Crisp heading arrow pointing UP (-Y) when headingDeg === 0 (North)
    const tipY = expanded ? -11.5 : -12;
    const wingX = expanded ? 7 : 7.5;
    const wingY = expanded ? 6.5 : 7;
    const notchY = expanded ? 2.8 : 3.2;
    ctx.beginPath();
    ctx.moveTo(0, tipY);
    ctx.lineTo(-wingX, wingY);
    ctx.lineTo(0, notchY);
    ctx.lineTo(wingX, wingY);
    ctx.closePath();
    ctx.fillStyle = '#fb7185';
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = expanded ? 1.8 : 2.1;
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
